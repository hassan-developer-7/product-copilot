import { Injectable, Inject } from '@nestjs/common';
import { z } from 'zod';
import { admin, reader, Fault, type Actor } from './http';
import { ProductQueryService } from './products';
import { ApprovalProposalService } from './proposals';
import { Audit } from './audit';
import { ToolRegistry } from './provider';
import { checkDeadline } from './limits';
export const toolCall = z.strictObject({
  name: z.string().max(64),
  args: z.record(z.string(), z.unknown()),
  id: z.string().max(256).optional(),
  signature: z.string().max(8192).optional(),
});
export function bounded(value: unknown) {
  if (Buffer.byteLength(JSON.stringify(value)) > 16384)
    throw new Fault(429, 'RESULT_BUDGET');
}
function identity(raw: unknown) {
  const name =
    raw && typeof raw === 'object' && 'name' in raw ? raw.name : null;
  return typeof name === 'string' &&
    name.length <= 64 &&
    Object.hasOwn(ToolRegistry, name)
    ? name
    : 'UNKNOWN';
}
@Injectable()
export class AiToolExecutor {
  constructor(
    @Inject(ProductQueryService) private query: ProductQueryService,
    @Inject(ApprovalProposalService) private proposals: ApprovalProposalService,
    @Inject(Audit) private audit: Audit,
  ) {}
  private record(
    actor: Actor,
    outcome: 'DENIED' | 'SUCCESS' | 'FAILED',
    toolName: string | null,
    reasonCode: string | null,
    details: {
      approvalId?: string;
      productId?: string;
      after?: { rejected: number; omitted: number };
    } = {},
  ) {
    return this.audit.record({
      actorId: actor.id,
      correlationId: actor.correlationId,
      source: 'SYSTEM',
      action: 'AI_TOOL',
      outcome,
      toolName,
      reasonCode,
      ...details,
    });
  }
  async rejectBatch(actor: Actor, calls: unknown[], reason: string) {
    const inspected = calls.slice(0, 4);
    for (const call of inspected)
      await this.record(actor, 'DENIED', identity(call), reason);
    if (reason === 'TOOL_BUDGET')
      await this.record(actor, 'DENIED', null, reason, {
        after: {
          rejected: calls.length,
          omitted: calls.length - inspected.length,
        },
      });
  }
  async execute(actor: Actor, raw: unknown, deadline: number) {
    const name = identity(raw);
    try {
      reader(actor);
      checkDeadline(deadline);
      const call = toolCall.parse(raw);
      if (name === 'UNKNOWN') throw new Fault(400, 'UNKNOWN_TOOL');
      const result = await this.dispatch(actor, call, deadline);
      bounded(result);
      await this.record(actor, 'SUCCESS', name, null, {
        approvalId: result.approval?.id,
        productId:
          result.approval?.before?.id ??
          (result.data && 'id' in result.data ? result.data.id : undefined),
      });
      return result;
    } catch (e) {
      const reason =
        e instanceof z.ZodError
          ? 'INVALID_ARGUMENTS'
          : e instanceof Fault
            ? e.code
            : 'TOOL_FAILURE';
      await this.record(
        actor,
        reason === 'TOOL_FAILURE' || reason === 'TIMEOUT' ? 'FAILED' : 'DENIED',
        name,
        reason,
      );
      throw e;
    }
  }
  private async dispatch(
    actor: Actor,
    { name, args }: z.infer<typeof toolCall>,
    deadline: number,
  ) {
    switch (name) {
      case 'listProducts': {
        const page = await this.query.list(
          actor,
          ToolRegistry.listProducts.parse(args),
        );
        return {
          data: {
            ...page,
            items: page.items.map(
              ({ sku, name, price, status, stock, category }) => ({
                sku,
                name,
                price,
                status,
                stock,
                category,
              }),
            ),
          },
        };
      }
      case 'getProductBySku':
        return {
          data: await this.query.bySku(
            actor,
            ToolRegistry.getProductBySku.parse(args).sku,
          ),
        };
      case 'proposeCreateProduct':
      case 'proposeUpdateProduct': {
        admin(actor);
        const data = ToolRegistry[name].parse(args);
        const operation =
          name === 'proposeCreateProduct' ? 'CREATE_PRODUCT' : 'UPDATE_PRODUCT';
        return {
          approval: await this.proposals.propose(
            actor,
            { operation, data },
            deadline,
          ),
        };
      }
      default:
        throw new Fault(400, 'UNKNOWN_TOOL');
    }
  }
}
