import { z } from 'zod';
import { AiModeSchema, DataSourceSchema } from './modes.js';

export const HealthResponseSchema = z
  .object({
    status: z.literal('ok'),
    service: z.literal('secure-ai-api-test-studio'),
    version: z.string().min(1),
    timestamp: z.string().datetime(),
    modes: z.object({ ai: AiModeSchema, dataSource: DataSourceSchema }).strict(),
  })
  .strict();
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
