import { describe, expect, it, vi } from 'vitest';
import { executeRequest, generateTests, importSpec, listCollections } from './studio-client.js';

const json = (b: unknown, status = 200): Response => new Response(JSON.stringify(b), { status });
const collection = {
  id: 'col_1',
  title: 'T',
  version: '1',
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass: 'local-file', importedAt: '2026-12-16T00:00:00.000Z' },
  declaredServers: [],
  tags: [],
  securitySchemes: [],
  operations: [],
};

describe('studio client', () => {
  it('returns a typed collection on import success and posts to a relative url', async () => {
    const f = vi.fn().mockResolvedValue(json({ collection, warnings: [] }, 201));
    const r = await importSpec({ source: 'file', filename: 'a.json', content: '{}' }, f);
    expect(r).toMatchObject({ ok: true, data: { collection: { id: 'col_1' } } });
    expect(f.mock.calls[0]?.[0]).toBe('/api/openapi/import');
  });
  it('returns the error envelope with details', async () => {
    const env = { error: { code: 'SPEC_INVALID', message: 'bad', details: [{ path: '/info', message: 'missing' }] } };
    const r = await importSpec({ source: 'spec-url', url: 'x' }, () => Promise.resolve(json(env, 400)));
    expect(r).toEqual({ ok: false, error: { code: 'SPEC_INVALID', message: 'bad', details: [{ path: '/info', message: 'missing' }] } });
  });
  it('reports a network failure', async () => {
    expect(await listCollections(() => Promise.reject(new Error('down')))).toEqual({
      ok: false,
      error: { code: 'NETWORK', message: 'Backend unreachable' },
    });
  });
  it('rejects a malformed success body', async () => {
    const r = await listCollections(() => Promise.resolve(json({ nope: 1 })));
    expect(r).toMatchObject({ ok: false, error: { code: 'BAD_RESPONSE' } });
  });
  it('posts exactly the ExecuteRequest body', async () => {
    const req = { collectionId: 'c', operationId: 'o', environmentId: 'e', pathParams: {}, queryParams: { a: '1' }, headers: {} };
    const f = vi.fn().mockResolvedValue(json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404));
    await executeRequest(req, f);
    const init = f.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual(req);
  });

  it('posts the generate request and parses the response', async () => {
    const req = { collectionId: 'c', operationId: 'o', environmentId: 'e', categories: ['positive' as const] };
    const body = { collectionId: 'c', operationId: 'o', environmentId: 'e', dataClass: 'synthetic', cases: [], warnings: [], truncated: false };
    const f = vi.fn().mockResolvedValue(json(body));
    expect(await generateTests(req, f)).toEqual({ ok: true, data: body });
    expect(f.mock.calls[0]?.[0]).toBe('/api/tests/generate');
    const init = f.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual(req);
  });
  it('maps a generate error envelope', async () => {
    const env = { error: { code: 'UNKNOWN_ENVIRONMENT', message: 'Unknown environment' } };
    const r = await generateTests({ collectionId: 'c', operationId: 'o', environmentId: 'e', categories: ['positive'] }, () => Promise.resolve(json(env, 400)));
    expect(r).toEqual({ ok: false, error: { code: 'UNKNOWN_ENVIRONMENT', message: 'Unknown environment' } });
  });
});
