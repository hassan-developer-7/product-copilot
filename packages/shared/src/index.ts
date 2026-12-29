import { z } from 'zod';

export const healthResponseSchema = z.strictObject({ status: z.literal('ok') });
export type HealthResponse = z.infer<typeof healthResponseSchema>;
export * from './auth';
export * from './products';
export * from './approvals';
export * from './ai';
