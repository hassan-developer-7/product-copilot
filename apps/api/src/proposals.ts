import { Inject, Injectable, Module } from '@nestjs/common';
import { z } from 'zod';
import { productSchema, proposal, approvalSchema, card } from '@copilot/shared';
import { Db, PrismaModule, type Tx } from './db';
import { Audit, AuditModule } from './audit';
import { ProductQueryService, QueryModule, checkTransition } from './products';
import { admin, Fault, type Actor } from './http';
import type { Approval } from '../generated/prisma/client';

const payloadSchema = z.strictObject({
  request: proposal,
  before: productSchema.nullable(),
});
export function unpack(row: Approval) {
  const { request, before } = payloadSchema.parse(row.payload);
  if (
    request.operation !== row.operation ||
    (request.operation === 'UPDATE_PRODUCT'
      ? !before ||
        before.id !== row.productId ||
        before.version !== row.baseVersion ||
        before.sku !== request.data.sku
      : before !== null)
  )
    throw new Fault(409, 'BUSINESS_RULE_VIOLATION');
  return { request, before };
}
export function view(row: Approval) {
  const { request, before } = unpack(row);
  return approvalSchema.parse({
    id: row.id,
    status: row.status,
    operation: row.operation,
    sku: request.data.sku,
    before,
    proposedChanges:
      request.operation === 'CREATE_PRODUCT'
        ? request.data
        : request.data.changes,
    expiresAt: row.expiresAt.toISOString(),
    result: row.result,
    reasonCode: row.reasonCode,
  });
}
export async function currentAdmin(tx: Tx, actor: Actor) {
  admin(actor);
  const user = await tx.user.findUnique({
    where: { id: actor.id },
    select: { role: true },
  });
  if (user?.role !== 'ADMIN') throw new Fault(403, 'FORBIDDEN');
}
@Injectable()
export class ApprovalProposalService {
  constructor(
    @Inject(Db) private db: Db,
    @Inject(Audit) private audit: Audit,
    @Inject(ProductQueryService) private query: ProductQueryService,
  ) {}
  async propose(actor: Actor, input: unknown, deadline = Date.now() + 20000) {
    admin(actor);
    const request = proposal.parse(input);
    const before =
      request.operation === 'UPDATE_PRODUCT'
        ? await this.query.bySku(actor, request.data.sku)
        : null;
    if (before && request.operation === 'UPDATE_PRODUCT')
      checkTransition(before, request.data.changes);
    const check = () => {
      if (Date.now() >= deadline) throw new Fault(504, 'TIMEOUT');
    };
    check();
    return this.db.$transaction(
      async (tx) => {
        await currentAdmin(tx, actor);
        check();
        const row = await tx.approval.create({
          data: {
            operation: request.operation,
            requestedById: actor.id,
            correlationId: actor.correlationId,
            productId: before?.id,
            baseVersion: before?.version,
            payload: { request, before },
            expiresAt: new Date(Date.now() + 900000),
          },
        });
        await this.audit.record(
          {
            action: 'PROPOSE',
            source: 'SYSTEM',
            outcome: 'SUCCESS',
            actorId: actor.id,
            approvalId: row.id,
            correlationId: actor.correlationId,
          },
          tx,
        );
        const {
          id,
          operation,
          status,
          sku,
          before: snapshot,
          proposedChanges,
          expiresAt,
        } = view(row);
        const response = card.parse({
          id,
          operation,
          status,
          sku,
          before: snapshot,
          proposedChanges,
          expiresAt,
        });
        // Validate the full outbound tool result before the transaction can commit.
        if (Buffer.byteLength(JSON.stringify({ approval: response })) > 16384)
          throw new Fault(429, 'RESULT_BUDGET');
        check();
        return response;
      },
      { timeout: Math.max(1, Math.min(5000, deadline - Date.now())) },
    );
  }
}
@Module({
  imports: [PrismaModule, AuditModule, QueryModule],
  providers: [ApprovalProposalService],
  exports: [ApprovalProposalService],
})
export class ProposalModule {}
