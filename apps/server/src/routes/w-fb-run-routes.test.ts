import {
  ErrorEnvelopeSchema,
  ImportResponseSchema,
  PreflightResponseSchema,
  RunListResponseSchema,
  TestCaseResponseSchema,
  TestRunDetailSchema,
  AiAssistResponseSchema,
  type TargetConfig,
  type TestCaseRef,
} from '@studio/contracts';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { createFallbackApp } from '../fallback/fallback-app.js';
import { loadAuthConfig } from '../modules/security/auth-config.js';
import { startTestServer, type TestServer } from '../test-utils/start-test-server.js';

const fixtures = fileURLToPath(new URL('../../../../fixtures/fallback/', import.meta.url));
const username = `u-${randomBytes(4).toString('hex')}`;
const password = randomBytes(12).toString('hex');
const env: NodeJS.ProcessEnv = { FALLBACK_AUTH_USERNAME: username, FALLBACK_AUTH_PASSWORD: password };
const config = { host: '127.0.0.1', port: 0, aiMode: 'mock', chargeDemoEnabled: false } as const;
const ENV_ID = 'charge-fallback';

let upstream: TestServer;
let studio: TestServer;
let collectionId = '';
let opIds: Record<string, string> = {};
const hits: string[] = [];
const authHeaders = new Set<string>();
const logged: string[] = [];
const bodies: string[] = [];
const restore: (() => void)[] = [];
let idCounter = 0;

const url = (path: string): string => `${studio.baseUrl}/api${path}`;
const send = async (method: string, path: string, body?: unknown): Promise<Response> => {
  const res = await fetch(url(path), {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  bodies.push(await res.clone().text());
  return res;
};
const post = (path: string, body: unknown) => send('POST', path, body);
const errorOf = async (res: Response) => ErrorEnvelopeSchema.parse(await res.json()).error;

async function makeCase(operation: string, over: Record<string, unknown> = {}, approve = true) {
  const res = await post('/tests', {
    collectionId,
    operationId: opIds[operation],
    category: 'positive',
    name: `case ${operation}`,
    request: { environmentId: ENV_ID, pathParams: {}, queryParams: {}, headers: {} },
    authIntent: 'none',
    assertions: [{ type: 'status', expected: 200 }],
    ...over,
  });
  expect(res.status).toBe(201);
  let testCase = TestCaseResponseSchema.parse(await res.json()).testCase;
  if (approve) {
    const ok = await post(`/tests/${testCase.id}/approve`, { expectedRevision: testCase.revision });
    testCase = TestCaseResponseSchema.parse(await ok.json()).testCase;
  }
  return testCase;
}
const refOf = (c: { id: string; revision: number }): TestCaseRef => ({ id: c.id, revision: c.revision });
const run = (refs: TestCaseRef[], confirmed: TestCaseRef[] = []) =>
  post('/tests/run', { collectionId, environmentId: ENV_ID, refs, confirmedStateChanges: confirmed });
const runOk = async (refs: TestCaseRef[], confirmed: TestCaseRef[] = []) => {
  const res = await run(refs, confirmed);
  expect(res.status).toBe(201);
  return TestRunDetailSchema.parse(await res.json());
};
const tokenCase = (operation: string, extra: Record<string, unknown> = {}, request: Record<string, unknown> = {}, assertions: unknown[] = [{ type: 'status', expected: 200 }]) =>
  makeCase(operation, {
    authIntent: 'configured',
    assertions,
    request: { environmentId: ENV_ID, pathParams: {}, queryParams: {}, headers: {}, credentialRef: 'fallback-token', ...request },
    ...extra,
  });

beforeAll(async () => {
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const spy = vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(inspect(args, { depth: 8 })));
    restore.push(() => spy.mockRestore());
  }
  const front = express();
  front.use((req, _res, next) => {
    hits.push(`${req.method} ${req.path}`);
    const header = req.get('authorization');
    if (header !== undefined && header.startsWith('Bearer ')) authHeaders.add(header.slice('Bearer '.length));
    next();
  });
  front.use(createFallbackApp({ auth: { username, password } }));
  upstream = await startTestServer(front);
  const registry: TargetConfig[] = [
    {
      id: ENV_ID,
      label: 'Fallback',
      status: 'enabled',
      verification: 'synthetic-fallback',
      origin: upstream.baseUrl,
      allowedMethods: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowPrivateNetwork: true,
    },
  ];
  const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'fb-run-routes-'));
  const configPath = join(dir, 'auth.json');
  writeFileSync(configPath, readFileSync(`${fixtures}auth-config.fallback.json`, 'utf8'));
  studio = await startTestServer(
    createApp({
      config,
      registry,
      authConfig: loadAuthConfig(configPath, registry, env),
      env,
      testCases: { newId: () => `tcr_${(idCounter++).toString(16).padStart(16, '0')}`, limits: { maxPerCollection: 200 } },
    }),
  );
  const imported = ImportResponseSchema.parse(
    await (await post('/openapi/import', { source: 'file', filename: 'a.json', content: readFileSync(`${fixtures}auth-crud.openapi.json`, 'utf8') })).json(),
  );
  collectionId = imported.collection.id;
  opIds = Object.fromEntries(imported.collection.operations.map((o) => [o.originalOperationId ?? o.id, o.id]));
  await post('/auth/authenticate', { profileId: 'fallback-token', collectionId });
});

afterAll(async () => {
  restore.forEach((r) => r());
  await studio.close();
  await upstream.close();
});

describe('stored runs', () => {
  it('stored run of cases references id+revision and assertions used; history unchanged after edit and delete', async () => {
    hits.length = 0;
    const generated = await makeCase('publicPing');
    const modified = await makeCase('publicPing', { name: 'to modify' });
    const patched = TestCaseResponseSchema.parse(
      await (await send('PATCH', `/tests/${modified.id}`, { expectedRevision: modified.revision, changes: { name: 'edited' } })).json(),
    ).testCase;
    const detail = await runOk([refOf(generated), refOf(patched)]);
    expect(detail.results).toHaveLength(2);
    expect(detail.results.map((r) => r.verdict)).toEqual(['passed', 'passed']);
    expect(detail.results.map((r) => r.caseRef)).toEqual([refOf(generated), refOf(patched)]);
    expect(detail.caseSnapshots?.[0]?.assertions).toEqual([{ type: 'status', expected: 200 }]);
    const before = JSON.stringify(detail);

    await send('PATCH', `/tests/${generated.id}`, { expectedRevision: generated.revision, changes: { name: 'renamed later' } });
    await send('DELETE', `/tests/${patched.id}?expectedRevision=${patched.revision}`);
    const again = TestRunDetailSchema.parse(await (await send('GET', `/runs/${detail.id}`)).json());
    expect(JSON.stringify(again)).toBe(before);
  });

  it('21 refs -> 400 with the exact count, zero upstream hits', async () => {
    hits.length = 0;
    const refs = Array.from({ length: 21 }, (_, i) => ({ id: `tcr_${i.toString(16).padStart(16, '0')}`, revision: 1 }));
    const res = await run(refs);
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(error.details)).toContain('21 cases selected; a run takes at most 20');
    expect(hits).toEqual([]);
  });

  it('Run Selected sends exactly the given ids', async () => {
    const a = await makeCase('publicPing', { name: 'a' });
    const b = await makeCase('publicPing', { name: 'b' });
    await makeCase('publicPing', { name: 'not selected' });
    hits.length = 0;
    const detail = await runOk([refOf(a), refOf(b)]);
    expect(detail.results).toHaveLength(2);
    expect(hits).toEqual(['GET /fallback/v1/public/ping', 'GET /fallback/v1/public/ping']);
  });

  it('blocked cases never dispatch', async () => {
    const review = await makeCase('publicPing', { name: 'unapproved' }, false);
    const writeCase = await tokenCase('createTestResource', { name: 'unauthorized write' }, { credentialRef: undefined }, [{ type: 'status', expected: 201 }]);
    hits.length = 0;
    const detail = await runOk([refOf(review), refOf(writeCase)]);
    expect(hits).toEqual([]);
    for (const r of detail.results) {
      expect(r.verdict).toBe('skipped');
      expect(r.skipReason).toBe('blocked');
      expect(r.blockReasons?.length).toBeGreaterThan(0);
    }
  });

  it('write without confirmation is blocked with a reason, zero hits', async () => {
    const created = await tokenCase('createTestResource', { name: 'needs confirm' }, { body: { label: 'x' } }, [{ type: 'status', expected: 201 }]);
    hits.length = 0;
    const detail = await runOk([refOf(created)]);
    expect(detail.results[0]?.skipReason).toBe('blocked');
    expect(detail.results[0]?.blockReasons?.map((b) => b.reason)).toContain('confirmation-required');
    expect(hits.filter((h) => h.startsWith('POST /fallback/v1/test-resources'))).toEqual([]);
  });

  it('authorized CRUD on qtek-test- ids with confirmation and fallback token passes', async () => {
    hits.length = 0;
    const post1 = await tokenCase('createTestResource', { name: 'crud post' }, { body: { label: 'x' } }, [{ type: 'status', expected: 201 }]);
    const created = await runOk([refOf(post1)], [refOf(post1)]);
    expect(created.results[0]?.verdict).toBe('passed');
    const id = 'qtek-test-1';
    const step = (operation: string, status: number, body?: unknown) =>
      tokenCase(operation, { name: `crud ${operation}` }, { pathParams: { resourceId: id }, ...(body === undefined ? {} : { body }) }, [{ type: 'status', expected: status }]);
    const cases = [await step('getTestResource', 200), await step('replaceTestResource', 200, { label: 'y' }), await step('updateTestResource', 200, { label: 'z' }), await step('deleteTestResource', 204)];
    const detail = await runOk(cases.map(refOf), cases.slice(1).map(refOf));
    expect(detail.results.map((r) => r.verdict)).toEqual(['passed', 'passed', 'passed', 'passed']);
    expect(hits.some((h) => h === `DELETE /fallback/v1/test-resources/${id}`)).toBe(true);
  });

  it('authentication alone does not authorize: an authenticated GET with no rule is blocked', async () => {
    const staff = await tokenCase('optionalPing', { name: 'no rule' });
    hits.length = 0;
    const detail = await runOk([refOf(staff)]);
    expect(hits).toEqual([]);
    expect(detail.results[0]?.blockReasons?.map((b) => b.reason)).toContain('no-authorization-rule');
  });

  it('expected 401 with intent synthetic-invalid passes; intent none sends no Authorization', async () => {
    const invalid = await makeCase('listTestResources', { name: 'expect 401', authIntent: 'synthetic-invalid', assertions: [{ type: 'status', expected: 401 }] });
    const none = await makeCase('listTestResources', { name: 'none', authIntent: 'none', assertions: [{ type: 'status', expected: 401 }] });
    authHeaders.clear();
    const noneRun = await runOk([refOf(none)]);
    expect(noneRun.results[0]?.verdict).toBe('passed');
    expect([...authHeaders]).toEqual([]);
    const invalidRun = await runOk([refOf(invalid)]);
    expect(invalidRun.results[0]?.verdict).toBe('passed');
    expect([...authHeaders].every((t) => t.startsWith('qtek-synthetic-invalid-'))).toBe(true);
  });

  it('TRACE/CONNECT are unrepresentable on the run route', async () => {
    const res = await post('/tests/run', { collectionId, environmentId: ENV_ID, cases: [{ id: 'x', operationId: 'TRACE /x', category: 'positive', request: { operationId: 'TRACE /x', environmentId: ENV_ID, pathParams: {}, queryParams: {}, headers: {}, method: 'TRACE' }, assertions: [], requiresReview: false, rationale: '' }] });
    expect(res.status).toBe(400);
  });

  it('legacy inline run still works and stays twin-checked', async () => {
    const designed = await post('/tests/generate', { collectionId, operationId: opIds['publicPing'], environmentId: ENV_ID, categories: ['positive'] });
    const { cases } = (await designed.json()) as { cases: Array<{ id: string; requiresReview: boolean }> };
    expect(cases.length).toBeGreaterThan(0);
    const ok = await post('/tests/run', { collectionId, environmentId: ENV_ID, cases: cases.slice(0, 1) });
    expect(ok.status).toBe(201);
    const tampered = await post('/tests/run', { collectionId, environmentId: ENV_ID, cases: [{ ...cases[0], assertions: [{ type: 'status', expected: 999 }] }] });
    expect(tampered.status).toBe(400);
  });
});

describe('preflight and history', () => {
  it('preflight all on 45 cases gives the batch plan; a body over 100 kb is accepted', async () => {
    await Promise.all(Array.from({ length: 45 }, (_, i) => makeCase('publicPing', { name: `bulk ${i}` })));
    const res = await post('/tests/preflight', { collectionId, environmentId: ENV_ID, selection: { kind: 'all', operationIds: [opIds['publicPing']] } });
    expect(res.status).toBe(200);
    const out = PreflightResponseSchema.parse(await res.json());
    expect(out.summary.selected).toBeGreaterThanOrEqual(45);
    const plan = out.batchPlan;
    expect(plan.required).toBe(true);
    expect(plan.batches.map((b) => b.length).slice(0, 2)).toEqual([20, 20]);
    expect(plan.message).toContain(`${out.eligibleRefs.length}`);
    expect(plan.message).toContain('20');

    const refs = Array.from({ length: 1000 }, (_, i) => ({ id: `tcr_${(0xfffff + i).toString(16).padStart(16, '0')}`, revision: 1 }));
    const big = JSON.stringify({ collectionId, environmentId: ENV_ID, selection: { kind: 'refs', refs } }, null, 8);
    expect(big.length).toBeGreaterThan(100 * 1024);
    const bigRes = await fetch(url('/tests/preflight'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: big });
    expect(bigRes.status).toBe(200);
    expect(PreflightResponseSchema.parse(await bigRes.json()).summary.stale).toBe(1000);
  });

  it('preflight rejects an unknown collection with 404', async () => {
    const res = await post('/tests/preflight', { collectionId: 'nope', environmentId: ENV_ID, selection: { kind: 'all' } });
    expect(res.status).toBe(404);
  });

  it('GET /api/runs lists newest first', async () => {
    const a = await makeCase('publicPing', { name: 'h1' });
    const first = await runOk([refOf(a)]);
    const second = await runOk([refOf(a)]);
    const list = RunListResponseSchema.parse(await (await send('GET', '/runs')).json());
    const ids = list.runs.map((r) => r.id);
    expect(ids.indexOf(second.id)).toBeLessThan(ids.indexOf(first.id));
  });

  it('token never appears in run detail, preflight, run list, or console', async () => {
    const text = [...bodies, ...logged].join('\n');
    expect(authHeaders.size).toBeGreaterThan(0);
    expect(text).not.toContain(password);
    for (const token of authHeaders) expect(text).not.toContain(token);
  });
});

describe('bulk generation eligibility', () => {
  it('reports currentlyEligible as a number from the server-side evaluator', async () => {
    const res = await post('/tests/generate', {
      collectionId,
      environmentId: ENV_ID,
      scope: { kind: 'operations', operationIds: [opIds['publicPing']] },
      categories: ['positive'],
    });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { summary: { currentlyEligible: number | null } };
    expect(typeof out.summary.currentlyEligible).toBe('number');
  });
});

describe('from-proposal', () => {
  const adopt = (body: unknown) => post('/tests/from-proposal', body);

  it('creates a review-required ai-proposal case that preflight blocks as not-approved; tampered or unknown id is refused', async () => {
    const assist = AiAssistResponseSchema.parse(
      await (await post('/ai/assist', { action: 'coverage-suggestions', collectionId, operationId: opIds['publicPing'], environmentId: ENV_ID })).json(),
    );
    const proposal = assist.proposedTests[0];
    expect(proposal).toBeDefined();
    const proposalId = proposal?.id ?? '';
    hits.length = 0;
    const res = await adopt({ collectionId, proposalId, environmentId: ENV_ID });
    expect(res.status).toBe(201);
    const stored = TestCaseResponseSchema.parse(await res.json()).testCase;
    expect(stored.reviewStatus).toBe('review-required');
    expect(stored.generation).toMatchObject({ kind: 'ai-proposal', generatedCaseId: proposalId });
    expect(stored.request.credentialRef).toBeUndefined();
    expect(hits).toEqual([]);

    const pre = PreflightResponseSchema.parse(
      await (await post('/tests/preflight', { collectionId, environmentId: ENV_ID, selection: { kind: 'refs', refs: [refOf(stored)] } })).json(),
    );
    expect(pre.cases[0]?.executable).toBe(false);
    expect(pre.cases[0]?.reasons.map((r) => r.reason)).toContain('not-approved');

    const tampered = await adopt({ collectionId, proposalId: `${proposalId.slice(0, -1)}${proposalId.endsWith('0') ? '1' : '0'}`, environmentId: ENV_ID });
    expect(tampered.status).toBe(404);
    expect((await errorOf(tampered)).message).toBe('Unknown AI proposal for this collection');
    expect((await adopt({ collectionId, proposalId: 'ai_XYZ', environmentId: ENV_ID })).status).toBe(400);
    expect((await adopt({ collectionId, proposalId, environmentId: ENV_ID, credentialRef: 'x' })).status).toBe(400);
  });
});
