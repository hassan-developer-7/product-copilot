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
@Injectable()
export class AiToolExecutor {
  constructor(
    @Inject(ProductQueryService) private query: ProductQueryService,
    @Inject(ApprovalProposalService) private proposals: ApprovalProposalService,
    @Inject(Audit) private audit: Audit,
  ) {}
  async record(
    actor: Actor,
    outcome: 'DENIED' | 'SUCCESS' | 'FAILED',
    reasonCode: string,
  ) {
    await this.audit.record({
      actorId: actor.id,
      correlationId: actor.correlationId,
      source: 'SYSTEM',
      action: 'AI_TOOL',
      outcome,
      reasonCode,
    });
  }
  async execute(actor: Actor, raw: unknown, deadline: number) {
    let name = 'UNKNOWN_TOOL';
    try {
      reader(actor);
      checkDeadline(deadline);
      const call = toolCall.parse(raw);
      if (!Object.hasOwn(ToolRegistry, call.name))
        throw new Fault(400, 'UNKNOWN_TOOL');
      name = call.name;
      const result = await this.dispatch(actor, call, deadline);
      bounded(result);
      await this.record(actor, 'SUCCESS', name);
      return result;
    } catch (e) {
      await this.record(
        actor,
        e instanceof Fault || e instanceof z.ZodError ? 'DENIED' : 'FAILED',
        name,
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
