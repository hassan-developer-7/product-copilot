import { z } from 'zod';
import { sku, createSchema, changesSchema, productSchema } from './products';
export const updateProposal = z.strictObject({ sku, changes: changesSchema });
export const proposal = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('CREATE_PRODUCT'),
    data: createSchema,
  }),
  z.strictObject({
    operation: z.literal('UPDATE_PRODUCT'),
    data: updateProposal,
  }),
]);
export const card = z.strictObject({
  id: z.uuid(),
  operation: z.enum(['CREATE_PRODUCT', 'UPDATE_PRODUCT']),
  status: z.enum(['PENDING', 'APPROVED', 'EXPIRED', 'REJECTED']),
  sku,
  before: productSchema.nullable(),
  proposedChanges: z.union([createSchema, changesSchema]),
  expiresAt: z.iso.datetime(),
});
export const approvalSchema = card.extend({
  result: productSchema.nullable(),
  reasonCode: z
    .enum([
      'USER_REJECTED',
      'DUPLICATE_SKU',
      'STALE_PRODUCT_VERSION',
      'BUSINESS_RULE_VIOLATION',
      'APPROVAL_EXPIRED',
    ])
    .nullable(),
});
export type ApprovalView = z.infer<typeof approvalSchema>;
