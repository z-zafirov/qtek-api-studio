import { HealthResponseSchema, type HealthResponse } from '@studio/contracts';

export type HealthState = { kind: 'ok'; health: HealthResponse } | { kind: 'error'; message: string };

export async function fetchHealth(fetchImpl: typeof fetch = fetch): Promise<HealthState> {
  let res: Response;
  try {
    res = await fetchImpl('/api/health');
  } catch {
    return { kind: 'error', message: 'Backend unreachable' };
  }
  if (!res.ok) return { kind: 'error', message: `Backend returned HTTP ${res.status}` };
  try {
    const parsed = HealthResponseSchema.safeParse(await res.json());
    if (parsed.success) return { kind: 'ok', health: parsed.data };
  } catch {
    // fall through to the schema-mismatch message
  }
  return { kind: 'error', message: 'Unexpected health response' };
}
