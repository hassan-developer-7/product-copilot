import { z } from 'zod';
import { card } from './approvals';
import { searchFields, sku } from './products';
export const listArgs = z.strictObject({
  ...searchFields,
  limit: z.number().int().min(1).max(20).default(10),
});
export const lookupArgs = z.strictObject({ sku });
export const chatInput = z.strictObject({
  message: z.string().trim().min(1).max(2000),
});
export const chatOutput = z.strictObject({
  message: z.string().min(1).max(8192),
  approvals: z.array(card).max(1),
  correlationId: z.uuid(),
});
