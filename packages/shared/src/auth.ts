import { z } from 'zod';
export const loginSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(256),
});
export const userSchema = z.strictObject({
  id: z.uuid(),
  email: z.email(),
  role: z.enum(['ADMIN', 'VIEWER']),
});
export type User = z.infer<typeof userSchema>;
export const empty = z.strictObject({});
export const errorSchema = z.strictObject({
  statusCode: z.number().int(),
  code: z.string(),
  message: z.string(),
  correlationId: z.uuid(),
});
