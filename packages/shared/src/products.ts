import { z } from 'zod';
export const sku = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{3,32}$/)
  .toUpperCase();
export const price = z
  .string()
  .regex(/^\d{1,8}(?:\.\d{1,2})?$/)
  .transform((v) => {
    const [whole, fraction = ''] = v.split('.');
    return whole.replace(/^0+(?=\d)/, '') + '.' + fraction.padEnd(2, '0');
  });
export const status = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);
const category = z.string().trim().min(1).max(60);
const stock = z.number().int().min(0).max(1000000);
const fields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
  category,
  price,
  stock,
};
export const createSchema = z.strictObject({ sku, ...fields });
export const changesSchema = z
  .strictObject({ ...fields, status })
  .partial()
  .refine((c) => Object.values(c).some((v) => v !== undefined));
export const patchSchema = z.strictObject({
  expectedVersion: z.number().int().positive(),
  changes: changesSchema,
});
export const productSchema = z.strictObject({
  ...fields,
  sku,
  status,
  id: z.uuid(),
  description: z.string().max(2000).nullable(),
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Product = z.infer<typeof productSchema>;
export type Changes = z.infer<typeof changesSchema>;
export type Create = z.infer<typeof createSchema>;
export const searchFields = {
  search: z.string().trim().min(1).max(120).optional(),
  status: status.optional(),
  category: category.optional(),
};
const integer = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d{1,7}$/)
      .transform(Number),
  ])
  .pipe(stock);
export const filters = z.strictObject({
  ...searchFields,
  minPrice: price.optional(),
  maxPrice: price.optional(),
  minStock: integer.optional(),
  maxStock: integer.optional(),
  offset: integer.default(0),
  limit: integer.pipe(z.number().min(1).max(50)).default(20),
});
export const pageSchema = z.strictObject({
  items: z.array(productSchema).max(50),
  hasMore: z.boolean(),
});
