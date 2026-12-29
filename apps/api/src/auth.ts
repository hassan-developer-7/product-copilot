import {
  Controller,
  Post,
  Get,
  Inject,
  Injectable,
  Module,
  UseGuards,
  Req,
  Res,
  ExecutionContext,
  CanActivate,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { Response } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import { hash, verify, argon2id } from 'argon2';
import { empty, loginSchema, userSchema } from '@copilot/shared';
import { Db, PrismaModule } from './db';
import { AuditModule, Audit } from './audit';
import { admin, Fault, type Context } from './http';

export function cookieConfig(env: NodeJS.ProcessEnv) {
  const origin = env.APP_ORIGIN;
  const production = env.NODE_ENV === 'production';
  const value = env.COOKIE_SECURE ?? String(production);
  if (!origin || !['true', 'false'].includes(value))
    throw Error('Invalid cookie configuration');
  const url = new URL(origin);
  const local =
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    origin !== url.origin ||
    (!local && (url.protocol !== 'https:' || value !== 'true'))
  )
    throw Error('Unsafe origin');
  return {
    origin,
    options: {
      httpOnly: true,
      secure: value === 'true',
      sameSite: 'lax' as const,
      path: '/',
    },
  };
}
@Injectable()
export class OriginGuard implements CanActivate {
  private config = cookieConfig(process.env);
  canActivate(ctx: ExecutionContext) {
    const r = ctx.switchToHttp().getRequest<Context>();
    return (
      ['GET', 'HEAD', 'OPTIONS'].includes(r.method) ||
      r.headers.origin === this.config.origin
    );
  }
}
const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
@Injectable()
class SessionService {
  constructor(@Inject(Db) private db: Db) {}
  async authenticate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Context>();
    const token = req.headers.cookie?.match(
      /(?:^|;\s*)copilot=([a-f0-9]{64})(?:;|$)/,
    )?.[1];
    const session =
      token &&
      (await this.db.session.findUnique({
        where: { tokenHash: digest(token) },
        include: { user: { select: { id: true, email: true, role: true } } },
      }));
    if (!session || session.expiresAt <= new Date())
      throw new Fault(401, 'UNAUTHORIZED');
    req.user = userSchema.parse(session.user);
    req.actor = Object.freeze({
      id: req.user.id,
      role: req.user.role,
      correlationId: req.correlationId,
    });
    req.sessionId = session.id;
    return true;
  }
}
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(SessionService) private sessions: SessionService) {}
  canActivate(ctx: ExecutionContext) {
    return this.sessions.authenticate(ctx);
  }
}
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    admin(ctx.switchToHttp().getRequest<Context>().actor);
    return true;
  }
}
@Injectable()
export class AuthService {
  private attempts = new Map<string, number[]>();
  private dummy = hash(randomBytes(32), { type: argon2id });
  constructor(
    @Inject(Db) private db: Db,
    @Inject(Audit) private audit: Audit,
  ) {}
  async login(req: Context) {
    const { email, password } = loginSchema.parse(req.body);
    const ip = req.socket.remoteAddress ?? 'unknown';
    const now = Date.now();
    for (const [key, times] of this.attempts)
      if (times.every((t) => t <= now - 60000)) this.attempts.delete(key);
    const times = (this.attempts.get(ip) ?? []).filter((t) => t > now - 60000);
    if (times.length >= 5 || (!times.length && this.attempts.size >= 4096))
      throw new Fault(429, 'RATE_LIMIT');
    // Reserve a slot before asynchronous work, releasing it on success.
    times.push(now);
    this.attempts.set(ip, times);
    const user = await this.db.user.findUnique({ where: { email } });
    const valid = await verify(
      user?.passwordHash ?? (await this.dummy),
      password,
    );
    if (!user || !valid) throw new Fault(401, 'UNAUTHORIZED');
    const current = this.attempts.get(ip);
    if (current?.includes(now)) current.splice(current.indexOf(now), 1);
    const token = randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 8 * 3600000);
    await this.db.$transaction(async (tx) => {
      await tx.session.create({
        data: { userId: user.id, tokenHash: digest(token), expiresAt: expires },
      });
      await this.audit.record(
        {
          action: 'LOGIN',
          source: 'SYSTEM',
          outcome: 'SUCCESS',
          actorId: user.id,
          correlationId: req.correlationId,
        },
        tx,
      );
    });
    return {
      token,
      expires,
      user: userSchema.parse({
        id: user.id,
        email: user.email,
        role: user.role,
      }),
    };
  }
  async logout(req: Context) {
    empty.parse(req.body ?? {});
    await this.db.$transaction(async (tx) => {
      await tx.session.deleteMany({
        where: { id: req.sessionId, userId: req.actor.id },
      });
      await this.audit.record(
        {
          action: 'LOGOUT',
          source: 'SYSTEM',
          outcome: 'SUCCESS',
          actorId: req.actor.id,
          correlationId: req.correlationId,
        },
        tx,
      );
    });
  }
}
@Controller('auth')
class AuthController {
  private config = cookieConfig(process.env);
  constructor(@Inject(AuthService) private service: AuthService) {}
  @Post('login') async login(
    @Req() req: Context,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { user, token, expires } = await this.service.login(req);
    res.cookie('copilot', token, { ...this.config.options, expires });
    return user;
  }
  @Get('me') @UseGuards(SessionGuard) me(@Req() req: Context) {
    return req.user;
  }
  @Post('logout') @UseGuards(SessionGuard) async logout(
    @Req() req: Context,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.service.logout(req);
    res.clearCookie('copilot', this.config.options);
    return {};
  }
}
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [AuthController],
  providers: [
    SessionService,
    AuthService,
    SessionGuard,
    AdminGuard,
    { provide: APP_GUARD, useClass: OriginGuard },
  ],
  exports: [SessionService, SessionGuard, AdminGuard],
})
export class AuthModule {}
