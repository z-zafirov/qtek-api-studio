import { describe, expect, it, vi } from 'vitest';
import { aiAssistResponse, aiDisabledStatus, aiPreview, exportResponse, runDetail } from '../components/fixtures.js';
import * as client from './studio-client.js';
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

  describe('stored-case, auth and run routes', () => {
    const rev = { expectedRevision: 2 };
    const draft = {} as Parameters<typeof client.createTestCase>[0];
    const table: [string, (f: typeof fetch) => Promise<unknown>, string, string, unknown?][] = [
      ['listAuthProfiles', (f) => client.listAuthProfiles(f), 'GET', '/api/auth/profiles'],
      ['getAuthStatus', (f) => client.getAuthStatus(undefined, f), 'GET', '/api/auth/status'],
      ['authenticate', (f) => client.authenticate({ profileId: 'p' }, f), 'POST', '/api/auth/authenticate', { profileId: 'p' }],
      ['disconnect', (f) => client.disconnect({ profileId: 'p' }, f), 'POST', '/api/auth/disconnect', { profileId: 'p' }],
      ['getOperationAuth', (f) => client.getOperationAuth({ collectionId: 'c', environmentId: 'e' }, f), 'GET', '/api/auth/operations?collectionId=c&environmentId=e'],
      ['listTestCases', (f) => client.listTestCases({ collectionId: 'c' }, f), 'GET', '/api/tests?collectionId=c'],
      ['getTestCase', (f) => client.getTestCase('t1', f), 'GET', '/api/tests/t1'],
      ['createTestCase', (f) => client.createTestCase(draft, f), 'POST', '/api/tests', draft],
      ['validateTestCase', (f) => client.validateTestCase(draft, f), 'POST', '/api/tests/validate', draft],
      ['updateTestCase', (f) => client.updateTestCase('t1', { expectedRevision: 1 } as never, f), 'PATCH', '/api/tests/t1', { expectedRevision: 1 }],
      ['deleteTestCase', (f) => client.deleteTestCase('t1', 3, f), 'DELETE', '/api/tests/t1?expectedRevision=3'],
      ['duplicateTestCase', (f) => client.duplicateTestCase('t1', rev, f), 'POST', '/api/tests/t1/duplicate', rev],
      ['approveTestCase', (f) => client.approveTestCase('t1', rev, f), 'POST', '/api/tests/t1/approve', rev],
      ['resetTestCase', (f) => client.resetTestCase('t1', rev, f), 'POST', '/api/tests/t1/reset', rev],
      ['bulkGenerateTests', (f) => client.bulkGenerateTests({ collectionId: 'c' } as never, f), 'POST', '/api/tests/generate', { collectionId: 'c' }],
      ['preflightTests', (f) => client.preflightTests({ collectionId: 'c' } as never, f), 'POST', '/api/tests/preflight', { collectionId: 'c' }],
      ['runStoredTests', (f) => client.runStoredTests({ collectionId: 'c' } as never, f), 'POST', '/api/tests/run', { collectionId: 'c' }],
      ['listRuns', (f) => client.listRuns(f), 'GET', '/api/runs'],
      ['getRun', (f) => client.getRun('r1', f), 'GET', '/api/runs/r1'],
      ['exportStoredPlaywright', (f) => client.exportStoredPlaywright({ collectionId: 'c' } as never, f), 'POST', '/api/export/playwright', { collectionId: 'c' }],
      ['adoptProposal', (f) => client.adoptProposal({ collectionId: 'c', proposalId: 'p', environmentId: 'e' }, f), 'POST', '/api/tests/from-proposal', { collectionId: 'c', proposalId: 'p', environmentId: 'e' }],
    ];
    it.each(table)('%s calls the documented method and path', async (_n, run, method, path, body) => {
      const f = vi.fn().mockResolvedValue(json({}));
      await run(f);
      expect(f.mock.calls[0]?.[0]).toBe(path);
      const init = f.mock.calls[0]?.[1] as RequestInit | undefined;
      expect(init?.method ?? 'GET').toBe(method);
      if (body !== undefined) expect(JSON.parse(init?.body as string)).toEqual(body);
    });
    it('query builders omit undefined and encode ids', async () => {
      const f = vi.fn().mockResolvedValue(json({}));
      await client.getAuthStatus('a b/c', f);
      await client.getOperationAuth({ collectionId: 'c&1', environmentId: 'e', credentialRef: undefined, authIntent: 'none' }, f);
      await client.listTestCases({ collectionId: 'c', operationId: undefined, environmentId: 'e x' }, f);
      await client.getTestCase('a/b', f);
      expect(f.mock.calls.map((c) => c[0])).toEqual([
        '/api/auth/status?profileId=a+b%2Fc',
        '/api/auth/operations?collectionId=c%261&environmentId=e&authIntent=none',
        '/api/tests?collectionId=c&environmentId=e+x',
        '/api/tests/a%2Fb',
      ]);
    });
    it('envelope reason is copied into ClientError', async () => {
      const env = { error: { code: 'AUTHORIZATION_DENIED', message: 'x', reason: 'method-not-allowed' } };
      expect(await client.runStoredTests({ collectionId: 'c' } as never, () => Promise.resolve(json(env, 403)))).toEqual({
        ok: false,
        error: { code: 'AUTHORIZATION_DENIED', message: 'x', reason: 'method-not-allowed' },
      });
    });
    it('a response that fails its schema is BAD_RESPONSE', async () => {
      const status = { profileId: 'p', label: 'P', kind: 'static-bearer', scheme: 'bearer', environmentId: 'e', origin: null, verification: null, state: 'ready', tokenAvailable: false, configErrors: [] };
      expect(await client.authenticate({ profileId: 'p' }, () => Promise.resolve(json(status)))).toMatchObject({ ok: true });
      const leaked = { ...status, ['tok' + 'en']: 'x' };
      expect(await client.authenticate({ profileId: 'p' }, () => Promise.resolve(json(leaked)))).toMatchObject({ ok: false, error: { code: 'BAD_RESPONSE' } });
    });
    it('authenticate body contains only profileId and collectionId', async () => {
      const f = vi.fn().mockResolvedValue(json({}));
      await client.authenticate({ profileId: 'p', collectionId: 'c', extra: 'x' } as never, f);
      const sent = JSON.parse((f.mock.calls[0]?.[1] as RequestInit).body as string) as Record<string, unknown>;
      expect(Object.keys(sent).sort()).toEqual(['collectionId', 'profileId']);
    });
  });
});
