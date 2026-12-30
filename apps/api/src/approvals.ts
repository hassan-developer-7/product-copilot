import {
  Controller,
  Get,
  Post,
  Injectable,
  Inject,
  Module,
  UseGuards,
  Req,
  Param,
  Body,
} from '@nestjs/common';
import { z } from 'zod';
import { empty, type Product } from '@copilot/shared';
import { Db, PrismaModule, type Tx } from './db';
import { AuthModule, AdminGuard, SessionGuard } from './auth';
import { Audit, AuditModule } from './audit';
import { ProductsModule, ProductService } from './products';
import { admin, Fault, type Actor, type Context } from './http';
import { currentAdmin, view, unpack } from './proposals';
import type { ReasonCode, Approval } from '../generated/prisma/client';
type Decision = 'inspect' | 'approve' | 'reject';
@Injectable()
export class ApprovalExecutionService {
  constructor(
    @Inject(Db) private db: Db,
    @Inject(ProductService) private products: ProductService,
    @Inject(Audit) private audit: Audit,
  ) {}
  async resolve(actor: Actor, id: string, decision: Decision, body: unknown) {
    admin(actor);
    z.uuid().parse(id);
    empty.parse(body);
    const attempt = (failure?: ReasonCode) =>
      this.db.$transaction(async (tx) => {
        await currentAdmin(tx, actor);
        // Serialize inspection and resolution, including races after a failed write rolls back.
        await tx.$queryRaw`SELECT id FROM "Approval" WHERE id=${id}::uuid AND "requestedById"=${actor.id}::uuid FOR UPDATE`;
        const row = await tx.approval.findUnique({ where: { id } });
        if (!row) throw new Fault(404, 'NOT_FOUND');
        if (row.requestedById !== actor.id) throw new Fault(403, 'FORBIDDEN');
        if (row.status !== 'PENDING') {
          if (decision === 'reject' && row.status !== 'EXPIRED')
            throw new Fault(409, 'CONFLICT');
          return row;
        }
        if (row.expiresAt <= new Date())
          return this.finish(tx, actor, row, 'APPROVAL_EXPIRED');
        if (decision === 'inspect') return row;
        // A conditional no-op update retains PENDING invariants until result and status can be written together.
        const claim = await tx.approval.updateMany({
          where: {
            id,
            status: 'PENDING',
            requestedById: actor.id,
            expiresAt: { gt: new Date() },
          },
          data: { status: 'PENDING' },
        });
        if (!claim.count)
          return this.finish(tx, actor, row, 'APPROVAL_EXPIRED');
        if (failure || decision === 'reject')
          return this.finish(tx, actor, row, failure ?? 'USER_REJECTED');
        const { request } = unpack(row);
        const product =
          request.operation === 'CREATE_PRODUCT'
            ? await this.products.write(tx, actor, request.data, undefined, id)
            : await this.products.write(
                tx,
                actor,
                {
                  changes: request.data.changes,
                  expectedVersion: row.baseVersion,
                },
                row.productId!,
                id,
              );
        return this.finish(tx, actor, row, null, product);
      });
    let row: Approval;
    let conflict: ReasonCode | undefined;
    try {
      row = await attempt();
    } catch (e) {
      if (
        !(e instanceof Fault) ||
        decision !== 'approve' ||
        !(
          e.code === 'STALE_PRODUCT_VERSION' ||
          e.code === 'DUPLICATE_SKU' ||
          e.code === 'BUSINESS_RULE_VIOLATION'
        )
      )
        throw e;
      conflict = e.code;
      row = await attempt(conflict);
    }
    if (decision !== 'inspect') {
      if (row.status === 'EXPIRED') throw new Fault(410, 'APPROVAL_EXPIRED');
      if (decision === 'approve' && row.status !== 'APPROVED')
        throw new Fault(409, row.reasonCode ?? 'CONFLICT');
      if (
        decision === 'reject' &&
        (row.status !== 'REJECTED' || row.reasonCode !== 'USER_REJECTED')
      )
        throw new Fault(409, 'CONFLICT');
    }
    return view(row);
  }
  private async finish(
    tx: Tx,
    actor: Actor,
    row: Approval,
    reasonCode: ReasonCode | null,
    result?: Product,
  ) {
    const status =
      reasonCode === 'APPROVAL_EXPIRED'
        ? 'EXPIRED'
        : reasonCode
          ? 'REJECTED'
          : 'APPROVED';
    const final = await tx.approval.update({
      where: { id: row.id, status: 'PENDING', requestedById: actor.id },
      data: { status, reasonCode, result, resolvedAt: new Date() },
    });
    await this.audit.record(
      {
        actorId: actor.id,
        approvalId: row.id,
        productId: result?.id ?? row.productId,
        correlationId: actor.correlationId,
        source: 'SYSTEM',
        reasonCode,
        action:
          status === 'APPROVED'
            ? 'APPROVE'
            : status === 'EXPIRED'
              ? 'EXPIRE'
              : 'REJECT',
        outcome:
          reasonCode && reasonCode !== 'USER_REJECTED' ? 'DENIED' : 'SUCCESS',
      },
      tx,
    );
    return final;
  }
}
@Controller('approvals')
@UseGuards(SessionGuard, AdminGuard)
class ApprovalController {
  constructor(
    @Inject(ApprovalExecutionService) private service: ApprovalExecutionService,
  ) {}
  @Get(':id') get(@Req() r: Context, @Param('id') id: string) {
    return this.service.resolve(r.actor, id, 'inspect', {});
  }
  @Post(':id/approve') approve(
    @Req() r: Context,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.resolve(r.actor, id, 'approve', empty.parse(body));
  }
  @Post(':id/reject') reject(
    @Req() r: Context,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.resolve(r.actor, id, 'reject', empty.parse(body));
  }
}
@Module({
  imports: [ProductsModule, PrismaModule, AuthModule, AuditModule],
  providers: [ApprovalExecutionService],
  controllers: [ApprovalController],
})
export class ApprovalsModule {}
