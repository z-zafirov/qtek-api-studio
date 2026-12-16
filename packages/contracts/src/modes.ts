import { z } from 'zod';

export const DataSourceSchema = z.enum(['live', 'fallback']);
export type DataSource = z.infer<typeof DataSourceSchema>;
