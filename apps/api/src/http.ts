import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { errorSchema, type User } from '@copilot/shared';
import { Audit } from './audit';
export type Actor = Readonly<
  Pick<User, 'id' | 'role'> & { correlationId: string }
>;
export interface Context extends Request {
  actor: Actor;
  correlationId: string;
  user: User;
  sessionId: string;
}
export class Fault extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
export function admin(actor: Actor) {
  if (actor?.role !== 'ADMIN') throw new Fault(403, 'FORBIDDEN');
}
export function reader(actor: Actor) {
  if (actor?.role !== 'VIEWER') admin(actor);
}
const errors: Record<number, [string, string]> = {
  400: ['INVALID_INPUT', 'Invalid request'],
  401: ['UNAUTHORIZED', 'Authentication required'],
  403: ['FORBIDDEN', 'Access denied'],
  404: ['NOT_FOUND', 'Not found'],
  409: ['CONFLICT', 'Conflict'],
  410: ['APPROVAL_EXPIRED', 'Approval expired'],
  429: ['RATE_LIMIT', 'Limit exceeded'],
  500: ['INTERNAL_ERROR', 'Unexpected error'],
  503: ['PROVIDER_UNAVAILABLE', 'Assistant unavailable'],
  504: ['TIMEOUT', 'Request timed out'],
};
function failedAction({ path, method }: Request) {
  if (path === '/api/auth/login') return 'LOGIN';
  if (path === '/api/auth/logout') return 'LOGOUT';
  if (path === '/api/ai/chat') return 'AI_REQUEST';
  if (method === 'POST' && path === '/api/products') return 'CREATE_PRODUCT';
  if (method === 'PATCH' && path.startsWith('/api/products/'))
    return 'UPDATE_PRODUCT';
  if (path.startsWith('/api/approvals/')) {
    if (path.endsWith('/approve')) return 'APPROVE';
    if (path.endsWith('/reject')) return 'REJECT';
  }
  return 'ACCESS';
}
@Catch()
export class SafeErrors implements ExceptionFilter {
  constructor(private audit: Audit) {}
  async catch(error: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<Context>();
    const response = host.switchToHttp().getResponse<Response>();
    const status =
      error instanceof Fault
        ? error.status
        : error instanceof z.ZodError
          ? 400
          : error instanceof HttpException && errors[error.getStatus()]
            ? error.getStatus()
            : 500;
    const [fallback, message] = errors[status];
    const code = error instanceof Fault ? error.code : fallback;
    const correlationId = req.correlationId ?? randomUUID();
    const action = failedAction(req);
    try {
      await this.audit.record({
        actorId: req.actor?.id,
        action,
        outcome: status >= 500 ? 'FAILED' : 'DENIED',
        source: 'SYSTEM',
        reasonCode: code,
        correlationId,
      });
    } catch {
      console.error('Audit unavailable', correlationId);
    }
    response
      .status(status)
      .json(
        errorSchema.parse({ code, message, statusCode: status, correlationId }),
      );
  }
}
