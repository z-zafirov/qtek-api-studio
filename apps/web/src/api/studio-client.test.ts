import { describe, expect, it, vi } from 'vitest';
import { aiAssistResponse, aiDisabledStatus, aiPreview, exportResponse, runDetail } from '../components/fixtures.js';
import { executeRequest, exportPlaywright, generateTests, getAiStatus, importSpec, listCollections, previewAiContext, requestAiAssist, runTests } from './studio-client.js';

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

  it('runTests POSTs /api/tests/run with the request and parses TestRunDetail', async () => {
    const req = { collectionId: 'c', environmentId: 'e', cases: [], includeIntentionalFailure: false };
    const f = vi.fn().mockResolvedValue(json(runDetail, 201));
    expect(await runTests(req, f)).toEqual({ ok: true, data: runDetail });
    expect(f.mock.calls[0]?.[0]).toBe('/api/tests/run');
    const init = f.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual(req);
  });
  it('maps a 409 RUN_IN_PROGRESS envelope to ClientError', async () => {
    const env = { error: { code: 'RUN_IN_PROGRESS', message: 'A test run is already in progress' } };
    const r = await runTests({ collectionId: 'c', environmentId: 'e', cases: [], includeIntentionalFailure: false }, () => Promise.resolve(json(env, 409)));
    expect(r).toEqual({ ok: false, error: { code: 'RUN_IN_PROGRESS', message: 'A test run is already in progress' } });
  });
  it('a malformed run body → BAD_RESPONSE', async () => {
    const r = await runTests({ collectionId: 'c', environmentId: 'e', cases: [], includeIntentionalFailure: false }, () => Promise.resolve(json({ id: 'run_x' }, 201)));
    expect(r).toMatchObject({ ok: false, error: { code: 'BAD_RESPONSE' } });
  });

  it('exportPlaywright POSTs /api/export/playwright with the request and parses the response', async () => {
    const req = { collectionId: 'c', environmentId: 'e', cases: [], includeIntentionalFailure: false };
    const f = vi.fn().mockResolvedValue(json(exportResponse));
    expect(await exportPlaywright(req, f)).toEqual({ ok: true, data: exportResponse });
    expect(f.mock.calls[0]?.[0]).toBe('/api/export/playwright');
    const init = f.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual(req);
  });
  it('maps an export refusal envelope to ClientError; a malformed body → BAD_RESPONSE', async () => {
    const req = { collectionId: 'c', environmentId: 'e', cases: [], includeIntentionalFailure: false };
    const env = { error: { code: 'VALIDATION_FAILED', message: 'Invalid export request' } };
    expect(await exportPlaywright(req, () => Promise.resolve(json(env, 400)))).toEqual({ ok: false, error: { code: 'VALIDATION_FAILED', message: 'Invalid export request' } });
    expect(await exportPlaywright(req, () => Promise.resolve(json({ filename: 'x' })))).toMatchObject({ ok: false, error: { code: 'BAD_RESPONSE' } });
  });

  describe('AI', () => {
    const req = { action: 'coverage-suggestions', collectionId: 'c', operationId: 'o', environmentId: 'e' } as const;
    it('getAiStatus GETs /api/ai/status', async () => {
      const f = vi.fn().mockResolvedValue(json(aiDisabledStatus));
      expect(await getAiStatus(f)).toEqual({ ok: true, data: aiDisabledStatus });
      expect(f.mock.calls[0]?.[0]).toBe('/api/ai/status');
    });
    it('previewAiContext and requestAiAssist POST the request body to their routes', async () => {
      const preview = vi.fn().mockResolvedValue(json(aiPreview));
      expect(await previewAiContext(req, preview)).toEqual({ ok: true, data: aiPreview });
      const assist = vi.fn().mockResolvedValue(json(aiAssistResponse));
      expect(await requestAiAssist(req, assist)).toEqual({ ok: true, data: aiAssistResponse });
      for (const [f, path] of [[preview, '/api/ai/context'], [assist, '/api/ai/assist']] as const) {
        expect(f.mock.calls[0]?.[0]).toBe(path);
        const init = f.mock.calls[0]?.[1] as RequestInit;
        expect([init.method, JSON.parse(init.body as string)]).toEqual(['POST', req]);
      }
    });
    it('maps AI_DISABLED, AI_UNAVAILABLE and AI_OUTPUT_INVALID envelopes; a malformed body is BAD_RESPONSE', async () => {
      for (const [status, code] of [[503, 'AI_DISABLED'], [503, 'AI_UNAVAILABLE'], [502, 'AI_OUTPUT_INVALID']] as const) {
        const env = { error: { code, message: 'm' } };
        expect(await requestAiAssist(req, () => Promise.resolve(json(env, status)))).toEqual({ ok: false, error: { code, message: 'm' } });
      }
      expect(await requestAiAssist(req, () => Promise.resolve(json({ summary: 'x' })))).toMatchObject({ ok: false, error: { code: 'BAD_RESPONSE' } });
      expect(await getAiStatus(() => Promise.resolve(json({ mode: 'bogus' })))).toMatchObject({ ok: false, error: { code: 'BAD_RESPONSE' } });
    });
  });
});
