import { describe, expect, it, vi } from 'vitest';
import { fetchHealth } from './health-client.js';

const body = {
  status: 'ok',
  service: 'secure-ai-api-test-studio',
  version: '0.1.0',
  timestamp: '2026-01-01T00:00:00.000Z',
  modes: { ai: 'disabled', dataSource: 'fallback' },
};
const json = (b: unknown, status = 200): Response => new Response(JSON.stringify(b), { status });

describe('fetchHealth', () => {
  it('returns ok for a valid body and calls the relative URL', async () => {
    const f = vi.fn().mockResolvedValue(json(body));
    const state = await fetchHealth(f);
    expect(state.kind).toBe('ok');
    expect(f).toHaveBeenCalledWith('/api/health');
  });
  it('reports non-2xx', async () => {
    expect(await fetchHealth(() => Promise.resolve(json({}, 503)))).toEqual({
      kind: 'error',
      message: 'Backend returned HTTP 503',
    });
  });
  it('reports a rejected fetch', async () => {
    expect(await fetchHealth(() => Promise.reject(new Error('down')))).toEqual({
      kind: 'error',
      message: 'Backend unreachable',
    });
  });
  it('reports an invalid body', async () => {
    expect(await fetchHealth(() => Promise.resolve(json({ nope: 1 })))).toEqual({
      kind: 'error',
      message: 'Unexpected health response',
    });
  });
});
