import { z } from 'zod';

export const AiModeSchema = z.enum(['live', 'mock', 'disabled']);
export type AiMode = z.infer<typeof AiModeSchema>;

export const DataSourceSchema = z.enum(['live', 'fallback']);
export type DataSource = z.infer<typeof DataSourceSchema>;
