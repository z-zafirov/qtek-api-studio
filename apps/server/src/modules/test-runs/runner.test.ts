import type { ApiCollection, ApiOperation, AuthorizationRule, ExecuteRequest, ExecutionResult, RunCaseInput, StoredTestCase, TargetConfig, TestCase, TestCaseRef } from '@studio/contracts';
import { RunStoredTestsRequestSchema, RunTestsRequestSchema, TestRunDetailSchema } from '@studio/contracts';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import type { RequestExecutor } from '../execution/index.js';
import { createAuthorizationPolicy } from '../security/authorization-policy.js';
import type { AuthManager } from '../security/auth-manager.js';
import type { TestCaseService } from '../test-cases/service.js';
import { createOpenApiImporter } from '../openapi-import/index.js';
import { designTests } from '../test-design/index.js';
import { loadSyntheticPairwiseFixture } from '../test-design/synthetic-fixture.js';
import { createTestRunner, type TestRunnerDeps } from './index.js';
import { createRunStore } from './store.js';

const env: TargetConfig = {
  id: 'charge-fallback',
  label: 'Fallback',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET'],
  allowPrivateNetwork: true,
};
const syntheticPairwise = loadSyntheticPairwiseFixture();
const importer = createOpenApiImporter({
  specSources: [],
  outbound: { timeoutMs: 500, maxResponseBytes: 5_000_000, lookup: (_h, _o, cb) => cb(null, []) },
  now: () => new Date('2026-12-16T00:00:00.000Z'),
});

let collection: ApiCollection;
let stationsCase: TestCase;
let sessionsCase: TestCase;
let reviewCase: TestCase;
beforeAll(async () => {
  collection = (await importer.importSpec({ source: 'file', filename: 'f.json', content: readFileSync(new URL('../../../../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8') })).collection;
  stationsCase = firstCase(collection, 'listStations');
  sessionsCase = firstCase(collection, 'listSessions');
  reviewCase = firstCase(collection, 'getStation');
});

const ok = (statusCode = 200): ExecutionResult => ({
  outcome: 'response',
  request: { method: 'GET', pathTemplate: '/x', url: 'http://127.0.0.1:4010/x', environmentId: 'charge-fallback', pathParams: {}, queryParams: {}, headers: {} },
  statusCode,
  statusText: 'OK',
  durationMs: 2,
  contentType: 'application/json',
  safeHeaders: {},
  body: { kind: 'json', value: [] },
});

interface Fake extends RequestExecutor {
  calls: ExecuteRequest[];
  maxInFlight: number;
}
function fakeExecutor(behave: (req: ExecuteRequest, index: number) => Promise<ExecutionResult> | ExecutionResult): Fake {
  let inFlight = 0;
  const fake: Fake = {
    calls: [],
    maxInFlight: 0,
    async execute(req) {
      const index = fake.calls.length;
      fake.calls.push(req);
      inFlight += 1;
      fake.maxInFlight = Math.max(fake.maxInFlight, inFlight);
      try {
        return await behave(req, index);
      } finally {
        inFlight -= 1;
      }
    },
  };
  return fake;
}

function setup(executor: RequestExecutor, over: Partial<TestRunnerDeps> = {}) {
  let id = 0;
  let tick = 0;
  const runs = createRunStore();
  const runner = createTestRunner({
    executor,
    collections: { get: (cid) => (cid === collection.id ? structuredClone(collection) : undefined) },
    registry: [env],
    syntheticPairwise,
    runs,
    clock: () => (tick += 10),
    now: () => new Date('2026-12-16T10:00:00.000Z'),
    newRunId: () => `run_${String((id += 1)).padStart(16, '0')}`,
    ...over,
  });
  return { runner, runs };
}
const variant = (mutate: (c: ApiCollection) => void): ApiCollection => {
  const copy = structuredClone(collection);
  mutate(copy);
  return copy;
};
const firstCase = (c: ApiCollection, originalId: string): TestCase => {
  const operation = c.operations.find((o) => o.originalOperationId === originalId);
  if (operation === undefined) throw new Error(originalId);
  return designTests({ collection: c, operation, categories: ['positive'], environment: env, syntheticPairwise }).cases[0] as TestCase;
};
const body = (cases: TestCase[], over: { reviewed?: boolean; demo?: boolean } = {}) =>
  RunTestsRequestSchema.parse({
    collectionId: collection.id,
    environmentId: 'charge-fallback',
    cases: cases.map((c): RunCaseInput => ({ ...c, reviewed: over.reviewed ?? false })),
    includeIntentionalFailure: over.demo ?? false,
  });
const never = new Promise<never>(() => undefined);
const deferred = () => {
  let resolve!: (r: ExecutionResult) => void;
  const promise = new Promise<ExecutionResult>((r) => (resolve = r));
  return { promise, resolve };
};

describe('startTestRun', () => {
  it('executes only the submitted cases, in order, one at a time (max in-flight = 1)', async () => {
    const executor = fakeExecutor(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return ok();
    });
    const { runner } = setup(executor);
    const run = await runner.startTestRun(body([sessionsCase, stationsCase]));
    expect(executor.calls.map((c) => c.operationId)).toEqual([sessionsCase.operationId, stationsCase.operationId]);
    expect(executor.maxInFlight).toBe(1);
    expect(run.results.map((r) => r.testCaseId)).toEqual([sessionsCase.id, stationsCase.id]);
    expect(run.limits).toEqual({ maxCases: 20, runTimeoutMs: 60_000, retries: 0, sequential: true });
  });
  it('no retries: a transport-error case is executed exactly once', async () => {
    const executor = fakeExecutor(() => ({ outcome: 'transport-error', request: ok().request, durationMs: 1, error: { code: 'TIMEOUT', message: 'timed out' } }));
    const run = await setup(executor).runner.startTestRun(body([stationsCase]));
    expect(executor.calls).toHaveLength(1);
    expect(run.results[0]).toMatchObject({ verdict: 'error', errorCode: 'TIMEOUT' });
  });
  it('unreviewed requiresReview case is skipped and the executor is never called for it', async () => {
    const executor = fakeExecutor(() => ok());
    const run = await setup(executor).runner.startTestRun(body([reviewCase]));
    expect(executor.calls).toHaveLength(0);
    expect(run.results[0]).toMatchObject({ verdict: 'skipped', skipReason: 'not-reviewed', reviewed: false, durationMs: 0 });
  });
  it('reviewed requiresReview case is executed', async () => {
    const executor = fakeExecutor(() => {
      throw new AppError(400, 'VALIDATION_FAILED', 'Invalid path parameter value');
    });
    const run = await setup(executor).runner.startTestRun(body([reviewCase], { reviewed: true }));
    expect(executor.calls).toHaveLength(1);
    expect(run.results[0]).toMatchObject({ verdict: 'error', errorCode: 'VALIDATION_FAILED', reviewed: true });
  });
  it('zero-assertion case is skipped no-assertions and never executed', async () => {
    const bare = variant((c) => c.operations.forEach((o) => (o.responses = {})));
    const noAssertions = firstCase(bare, 'listStations');
    expect(noAssertions.assertions).toHaveLength(0);
    const executor = fakeExecutor(() => ok());
    const run = await setup(executor, { collections: { get: () => structuredClone(bare) } }).runner.startTestRun(body([noAssertions], { reviewed: true }));
    expect(executor.calls).toHaveLength(0);
    expect(run.results[0]).toMatchObject({ verdict: 'skipped', skipReason: 'no-assertions' });
  });
  it('a thrown AppError in case 2 does not stop case 3', async () => {
    const executor = fakeExecutor((_req, index) => {
      if (index === 1) throw new AppError(403, 'DESTINATION_DENIED', 'Method GET is not allowed on this environment');
      return ok();
    });
    const run = await setup(executor).runner.startTestRun(body([stationsCase, sessionsCase, reviewCase], { reviewed: true }));
    expect(run.results.map((r) => r.verdict)).toEqual(['passed', 'error', 'failed']);
    expect(run.results[1]?.errorCode).toBe('DESTINATION_DENIED');
    expect(executor.calls).toHaveLength(3);
  });
  it('run timeout: in-flight case → error RUN_TIMEOUT, later cases skipped run-timeout, status timed-out, report.timedOut', async () => {
    const executor = fakeExecutor((_req, index) => (index === 0 ? ok() : never));
    const { runner } = setup(executor, { runTimeoutMs: 40 });
    const run = await runner.startTestRun(body([stationsCase, sessionsCase, reviewCase], { reviewed: true }));
    expect(run.results.map((r) => [r.verdict, r.errorCode ?? r.skipReason])).toEqual([
      ['passed', undefined],
      ['error', 'RUN_TIMEOUT'],
      ['skipped', 'run-timeout'],
    ]);
    expect(run.status).toBe('timed-out');
    expect(run.report.timedOut).toBe(true);
    expect(run.limits.runTimeoutMs).toBe(40);
    expect(executor.calls).toHaveLength(2);
  });
  it('second start while a run is in flight → 409 RUN_IN_PROGRESS; nothing stored', async () => {
    const gate = deferred();
    const executor = fakeExecutor(() => gate.promise);
    const { runner, runs } = setup(executor);
    const first = runner.startTestRun(body([stationsCase]));
    const second = await runner.startTestRun(body([sessionsCase])).catch((e: unknown) => e);
    expect(second).toBeInstanceOf(AppError);
    expect(second).toMatchObject({ status: 409, code: 'RUN_IN_PROGRESS', message: 'A test run is already in progress' });
    gate.resolve(ok());
    const run = await first;
    expect(executor.calls).toHaveLength(1);
    expect(runs.get(run.id)).toBeDefined();
    expect(runner.getRun('run_0000000000000002')).toBeUndefined();
  });
  it('lock stays held until a timed-out dangling execute settles', async () => {
    const gate = deferred();
    const executor = fakeExecutor(() => gate.promise);
    const { runner } = setup(executor, { runTimeoutMs: 20 });
    const run = await runner.startTestRun(body([stationsCase]));
    expect(run.results[0]?.errorCode).toBe('RUN_TIMEOUT');
    await expect(runner.startTestRun(body([sessionsCase]))).rejects.toMatchObject({ code: 'RUN_IN_PROGRESS' });
    gate.resolve(ok());
    await new Promise((r) => setTimeout(r, 0));
    const again = await runner.startTestRun(body([sessionsCase]));
    expect(again.results[0]?.verdict).toBe('passed');
    expect(executor.calls).toHaveLength(2);
  });
  it('preflight refusal executes nothing and stores nothing, and does not take the lock', async () => {
    const executor = fakeExecutor(() => ok());
    const { runner } = setup(executor);
    await expect(runner.startTestRun(body([{ ...stationsCase, assertions: [] }]))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(executor.calls).toHaveLength(0);
    expect(runner.getRun('run_0000000000000001')).toBeUndefined();
    const run = await runner.startTestRun(body([stationsCase]));
    expect(run.results[0]?.verdict).toBe('passed');
  });
  it('an unknown collection is refused 404 before anything runs', async () => {
    const executor = fakeExecutor(() => ok());
    await expect(setup(executor).runner.startTestRun({ ...body([stationsCase]), collectionId: 'nope' })).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(executor.calls).toHaveLength(0);
  });
  it('stored run equals returned run; counts equal report.counts; durationMs from the injected clock', async () => {
    const executor = fakeExecutor((_r, index) => ok(index === 0 ? 200 : 500));
    const { runner } = setup(executor);
    const run = await runner.startTestRun(body([stationsCase, sessionsCase, reviewCase], { demo: true }));
    expect(runner.getRun(run.id)).toEqual(run);
    expect(TestRunDetailSchema.safeParse(run).success).toBe(true);
    expect(run.report.counts).toEqual({ passed: run.passed, failed: run.failed, errors: run.errors, skipped: run.skipped, total: run.results.length });
    expect(run).toMatchObject({ passed: 1, failed: 2, skipped: 1, errors: 0 });
    expect(run.results.at(-1)?.intentionalFailure).toBe(true);
    // The clock ticks 10 per call: t0 once, then one reading per executed case start and end.
    expect(run.durationMs).toBe(run.report.durationMs);
    expect(run.durationMs).toBeGreaterThan(0);
    expect(run.startedAt).toBe('2026-12-16T10:00:00.000Z');
    expect(run.id).toBe('run_0000000000000001');
  });
  it('ExecuteRequest is built explicitly: collectionId added, environmentId from the run, no extra keys', async () => {
    const executor = fakeExecutor(() => ok());
    await setup(executor).runner.startTestRun(body([stationsCase]));
    const sent = executor.calls[0] as ExecuteRequest;
    expect(sent).toEqual({
      collectionId: collection.id,
      operationId: stationsCase.operationId,
      environmentId: 'charge-fallback',
      pathParams: stationsCase.request.pathParams,
      queryParams: stationsCase.request.queryParams,
      headers: stationsCase.request.headers,
    });
  });
  it('a case request the executor contract would reject becomes a visible VALIDATION_FAILED error, not a call', async () => {
    const wide = variant((c) => {
      const op = c.operations.find((o) => o.originalOperationId === 'listStations');
      if (op === undefined) throw new Error('listStations');
      op.parameters = [
        { name: 'q', in: 'query', required: true, deprecated: false, schema: { type: 'string' }, example: 'x'.repeat(3000), serialization: { style: 'form', explode: true, supported: true } },
      ];
    });
    const oversized = firstCase(wide, 'listStations');
    expect(oversized.request.queryParams['q']).toHaveLength(3000);
    const executor = fakeExecutor(() => ok());
    const run = await setup(executor, { collections: { get: () => structuredClone(wide) } }).runner.startTestRun(body([oversized]));
    expect(executor.calls).toHaveLength(0);
    expect(run.results[0]).toMatchObject({ verdict: 'error', errorCode: 'VALIDATION_FAILED' });
  });
});

describe('startStoredRun', () => {
  const API = { title: 'Demo', version: '1' };
  const storedEnv: TargetConfig = { ...env, id: 'env-a', allowedMethods: ['GET', 'HEAD', 'OPTIONS', 'POST'] };
  const baseOp = (id: string, method: ApiOperation['method'], path: string, secured = false): ApiOperation => ({
    id,
    method,
    path,
    tags: [],
    deprecated: false,
    security: secured ? [{ schemes: [{ name: 'bearerAuth', scopes: [] }] }] : [],
    requiresAuth: secured,
    securitySource: secured ? 'operation' : 'none',
    authOptional: false,
    parameters: [],
    responses: {},
  });
  const small: ApiCollection = {
    id: 'c1',
    title: API.title,
    version: API.version,
    openapiVersion: '3.0.3',
    provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-01-01T00:00:00.000Z' },
    declaredServers: [],
    tags: [],
    securitySchemes: [{ name: 'bearerAuth', type: 'http', scheme: 'bearer' }],
    globalSecurity: [],
    operations: [baseOp('list', 'GET', '/things'), baseOp('me', 'GET', '/me', true), baseOp('create', 'POST', '/things')],
  };
  const rules: AuthorizationRule[] = [
    { id: 'r-create', environmentId: 'env-a', api: API, note: 't', operations: [{ method: 'POST', path: '/things' }], credentialRefs: ['anonymous'] },
    { id: 'r-me', environmentId: 'env-a', api: API, note: 't', operations: [{ method: 'GET', path: '/me' }], credentialRefs: ['prof-a'] },
  ];
  let seq = 0;
  const mk = (over: Partial<StoredTestCase> = {}, request: Partial<StoredTestCase['request']> = {}): StoredTestCase => {
    seq += 1;
    const id = `tcr_${seq.toString(16).padStart(16, '0')}`;
    const operationId = over.operationId ?? 'list';
    return {
      id,
      operationId,
      category: 'positive',
      request: { operationId, environmentId: 'env-a', pathParams: {}, queryParams: {}, headers: {}, ...request },
      assertions: [{ type: 'status', expected: 200 }],
      requiresReview: true,
      rationale: '',
      collectionId: 'c1',
      name: `case ${seq}`,
      description: '',
      notes: '',
      origin: 'manual',
      generation: null,
      duplicatedFrom: null,
      authIntent: 'none',
      preconditions: [],
      reviewStatus: 'approved',
      revision: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      approvedAt: null,
      approvedRevision: null,
      modified: false,
      hasGeneratedBaseline: false,
      validation: { valid: true, draft: false, issues: [] },
      ...over,
    };
  };
  const refOf = (c: StoredTestCase): TestCaseRef => ({ id: c.id, revision: c.revision });

  function repo(initial: StoredTestCase[]) {
    const cases = new Map(initial.map((c) => [c.id, structuredClone(c)]));
    const service: Pick<TestCaseService, 'get' | 'getRevision' | 'list'> = {
      get(id) {
        const found = cases.get(id);
        if (found === undefined) throw new AppError(404, 'NOT_FOUND', 'Test case not found');
        return structuredClone(found);
      },
      getRevision: (ref) => {
        const found = cases.get(ref.id);
        return found?.revision === ref.revision ? structuredClone(found) : undefined;
      },
      list: (q) => {
        const all = [...cases.values()].filter((c) => c.collectionId === q.collectionId);
        return { collectionId: q.collectionId, storage: 'in-memory', total: all.length, testCases: structuredClone(all), generation: [] };
      },
    };
    return { cases, service };
  }

  const authState = { expired: false };
  const fakeAuth = (): Pick<AuthManager, 'resolve' | 'isTokenOperation' | 'profiles'> => ({
    profiles: () => [{ id: 'prof-a', label: 'A', kind: 'static-bearer', scheme: 'bearer', environmentId: 'env-a' }],
    isTokenOperation: () => false,
    resolve: (_ref, b) => (authState.expired ? { ok: false, reason: 'credential-expired', message: 'Token expired' } : { ok: true, scheme: b.scheme, headerValue: 'X', secrets: [] }),
  });

  function stored(initial: StoredTestCase[], executor: RequestExecutor, over: Partial<TestRunnerDeps> = {}) {
    authState.expired = false;
    const r = repo(initial);
    const built = setup(executor, {
      collections: { get: (cid) => (cid === 'c1' ? structuredClone(small) : undefined) },
      registry: [storedEnv],
      testCases: r.service,
      policy: createAuthorizationPolicy(rules),
      auth: fakeAuth(),
      ...over,
    });
    return { ...built, ...r };
  }
  const req = (refs: TestCaseRef[], confirmed: TestCaseRef[] = []) =>
    RunStoredTestsRequestSchema.parse({ collectionId: 'c1', environmentId: 'env-a', refs, confirmedStateChanges: confirmed });

  it('runs exact revisions in ref order, one at a time', async () => {
    const a = mk();
    const b = mk();
    const executor = fakeExecutor(async () => ok());
    const { runner } = stored([a, b], executor);
    const run = await runner.startStoredRun(req([refOf(b), refOf(a)]));
    expect(run.results.map((r) => r.caseRef)).toEqual([refOf(b), refOf(a)]);
    expect(executor.maxInFlight).toBe(1);
    expect(run.selection).toEqual({ kind: 'stored', requested: 2 });
    expect(run.caseSnapshots?.map((s) => s.ref)).toEqual([refOf(b), refOf(a)]);
    expect(executor.calls[0]).toEqual({ collectionId: 'c1', operationId: 'list', environmentId: 'env-a', pathParams: {}, queryParams: {}, headers: {}, authIntent: 'none', confirmStateChange: false });
  });

  it('mixed generated, manual and modified suite runs; origins in results', async () => {
    const m = mk();
    const g = mk({ origin: 'generated', requiresReview: false, reviewStatus: 'not-required' });
    const x = mk({ origin: 'generated', modified: true });
    const run = await stored([m, g, x], fakeExecutor(() => ok())).runner.startStoredRun(req([refOf(m), refOf(g), refOf(x)]));
    expect(run.results.map((r) => [r.origin, r.verdict])).toEqual([['manual', 'passed'], ['generated', 'passed'], ['modified', 'passed']]);
    expect(run.report.byOrigin?.map((o) => o.key)).toEqual(['generated', 'manual', 'modified']);
    expect(run.report.design?.storedCases).toEqual({ generated: 1, manual: 1, modified: 1 });
  });

  it('a stale revision is blocked revision-changed and not executed; the latest approved revision runs when referenced', async () => {
    const a = mk();
    const executor = fakeExecutor(() => ok());
    const { runner, cases } = stored([a], executor);
    cases.set(a.id, { ...a, revision: 2 });
    const stale = await runner.startStoredRun(req([refOf(a)]));
    expect(executor.calls).toHaveLength(0);
    expect(stale.results[0]).toMatchObject({ verdict: 'skipped', skipReason: 'blocked' });
    expect(stale.results[0]?.blockReasons?.[0]?.reason).toBe('revision-changed');
    expect(stale.caseSnapshots).toEqual([]);
    const latest = await runner.startStoredRun(req([{ id: a.id, revision: 2 }]));
    expect(latest.results[0]?.verdict).toBe('passed');
    expect(executor.calls).toHaveLength(1);
  });

  it('a deleted case is blocked case-deleted', async () => {
    const a = mk();
    const executor = fakeExecutor(() => ok());
    const { runner, cases } = stored([a], executor);
    cases.delete(a.id);
    const run = await runner.startStoredRun(req([refOf(a)]));
    expect(run.results[0]?.blockReasons?.map((b) => b.reason)).toEqual(['case-deleted']);
    expect(executor.calls).toHaveLength(0);
  });

  it('unapproved case blocked not-approved, executor not called', async () => {
    const a = mk({ reviewStatus: 'review-required' });
    const executor = fakeExecutor(() => ok());
    const run = await stored([a], executor).runner.startStoredRun(req([refOf(a)]));
    expect(run.results[0]).toMatchObject({ verdict: 'skipped', skipReason: 'blocked' });
    expect(run.results[0]?.blockReasons?.map((b) => b.reason)).toContain('not-approved');
    expect(executor.calls).toHaveLength(0);
    expect(run.report.counts.blocked).toBe(1);
  });

  it('state-changing case without confirmation is blocked confirmation-required with zero calls; confirmed runs', async () => {
    const a = mk({ operationId: 'create' });
    const executor = fakeExecutor(() => ok(201));
    const { runner } = stored([a], executor);
    const blocked = await runner.startStoredRun(req([refOf(a)]));
    expect(blocked.results[0]?.blockReasons?.map((b) => b.reason)).toEqual(['confirmation-required']);
    expect(blocked.results[0]?.stateChanging).toBe(true);
    expect(executor.calls).toHaveLength(0);
    const confirmed = await runner.startStoredRun(req([refOf(a)], [refOf(a)]));
    expect(confirmed.results[0]?.verdict).toBe('failed');
    expect(executor.calls[0]).toMatchObject({ operationId: 'create', confirmStateChange: true, authIntent: 'none' });
    expect(confirmed.confirmedStateChanges).toEqual([refOf(a)]);
  });

  it('confirmation for a ref outside the run is 400', async () => {
    const a = mk();
    const b = mk();
    const executor = fakeExecutor(() => ok());
    const { runner } = stored([a, b], executor);
    await expect(runner.startStoredRun(req([refOf(a)], [refOf(b)]))).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED', details: [{ path: 'confirmedStateChanges.0' }] });
    expect(executor.calls).toHaveLength(0);
  });

  it('missing credential produces blocked credential-missing', async () => {
    const a = mk({ operationId: 'me', authIntent: 'configured' });
    const executor = fakeExecutor(() => ok());
    const run = await stored([a], executor).runner.startStoredRun(req([refOf(a)]));
    expect(run.results[0]?.blockReasons?.map((b) => b.reason)).toContain('credential-missing');
    expect(executor.calls).toHaveLength(0);
  });

  it('token expired mid-run blocks later protected cases, no retry, no reauth', async () => {
    const a = mk({ operationId: 'me', authIntent: 'configured' }, { credentialRef: 'prof-a' });
    const b = mk({ operationId: 'me', authIntent: 'configured' }, { credentialRef: 'prof-a' });
    const c = mk();
    const executor = fakeExecutor(() => {
      authState.expired = true;
      return ok();
    });
    const { runner } = stored([a, b, c], executor);
    const run = await runner.startStoredRun(req([refOf(a), refOf(b), refOf(c)]));
    expect(run.results.map((r) => r.verdict)).toEqual(['passed', 'skipped', 'passed']);
    expect(run.results[1]?.blockReasons?.map((x) => x.reason)).toEqual(['credential-expired']);
    expect(executor.calls).toHaveLength(2);
  });

  it('executor refusal with reason becomes blocked, without reason stays error', async () => {
    const a = mk();
    const b = mk();
    const executor = fakeExecutor((_r, i) => {
      if (i === 0) throw new AppError(401, 'CREDENTIAL_UNAVAILABLE', 'Credential expired', undefined, 'credential-expired');
      throw new AppError(400, 'VALIDATION_FAILED', 'bad');
    });
    const run = await stored([a, b], executor).runner.startStoredRun(req([refOf(a), refOf(b)]));
    expect(run.results[0]).toMatchObject({ verdict: 'skipped', skipReason: 'blocked', errorCode: 'CREDENTIAL_UNAVAILABLE' });
    expect(run.results[1]).toMatchObject({ verdict: 'error', errorCode: 'VALIDATION_FAILED' });
    expect(executor.calls).toHaveLength(2);
  });

  it('expected 401 assertion passes', async () => {
    const a = mk({ assertions: [{ type: 'status', expected: 401 }] });
    const run = await stored([a], fakeExecutor(() => ok(401))).runner.startStoredRun(req([refOf(a)]));
    expect(run.results[0]?.verdict).toBe('passed');
  });

  it('edit and delete after the run leave the stored run unchanged', async () => {
    const a = mk();
    const { runner, cases } = stored([a], fakeExecutor(() => ok()));
    const run = await runner.startStoredRun(req([refOf(a)]));
    cases.set(a.id, { ...a, revision: 2, name: 'edited', assertions: [] });
    cases.delete(a.id);
    expect(runner.getRun(run.id)).toEqual(run);
    expect(run.caseSnapshots?.[0]?.name).toBe(a.name);
  });

  it('edit during the run does not change what runs', async () => {
    const a = mk({ queryParams: {} } as Partial<StoredTestCase>);
    const b = mk();
    const gate = deferred();
    const executor = fakeExecutor((_r, i) => (i === 0 ? gate.promise : ok()));
    const { runner, cases } = stored([a, b], executor);
    const pending = runner.startStoredRun(req([refOf(a), refOf(b)]));
    await new Promise((r) => setTimeout(r, 0));
    cases.set(b.id, { ...b, revision: 2, request: { ...b.request, queryParams: { x: '1' } } });
    gate.resolve(ok());
    const run = await pending;
    expect(run.results.map((r) => r.verdict)).toEqual(['passed', 'passed']);
    expect(executor.calls[1]?.queryParams).toEqual({});
  });

  it('cases from another collection are 400', async () => {
    const a = mk({ collectionId: 'other' });
    const executor = fakeExecutor(() => ok());
    await expect(stored([a], executor).runner.startStoredRun(req([refOf(a)]))).rejects.toMatchObject({ status: 400, details: [{ path: 'refs.0' }] });
    expect(executor.calls).toHaveLength(0);
  });

  it('request-level refusals: unknown collection 404, unknown environment 400, no testCases 400', async () => {
    const a = mk();
    const { runner } = stored([a], fakeExecutor(() => ok()));
    await expect(runner.startStoredRun({ ...req([refOf(a)]), collectionId: 'nope' })).rejects.toMatchObject({ status: 404 });
    await expect(runner.startStoredRun({ ...req([refOf(a)]), environmentId: 'zzz' })).rejects.toMatchObject({ status: 400, code: 'UNKNOWN_ENVIRONMENT' });
    const bare = setup(fakeExecutor(() => ok()));
    await expect(bare.runner.startStoredRun(req([refOf(a)]))).rejects.toMatchObject({ status: 400, message: 'Stored test cases are not available' });
  });

  it('blocked cases are counted, never omitted: results.length === refs.length', async () => {
    const a = mk();
    const b = mk({ reviewStatus: 'review-required' });
    const c = mk({ operationId: 'create' });
    const run = await stored([a, b, c], fakeExecutor(() => ok())).runner.startStoredRun(req([refOf(a), refOf(b), refOf(c), { id: 'tcr_ffffffffffffffff', revision: 1 }]));
    expect(run.results).toHaveLength(4);
    expect(run.skipped).toBe(3);
    expect(run.report.counts).toMatchObject({ total: 4, blocked: 3 });
    expect(run.report.selection?.requestedCases).toBe(4);
  });

  it('409 while a stored or inline run is in flight; listRuns is newest first', async () => {
    const a = mk();
    const gate = deferred();
    const executor = fakeExecutor(() => gate.promise);
    const { runner } = stored([a], executor);
    const first = runner.startStoredRun(req([refOf(a)]));
    await expect(runner.startStoredRun(req([refOf(a)]))).rejects.toMatchObject({ status: 409, code: 'RUN_IN_PROGRESS' });
    await expect(runner.startTestRun(body([stationsCase]))).rejects.toMatchObject({ status: 409, code: 'RUN_IN_PROGRESS' });
    gate.resolve(ok());
    await first;
    const second = await runner.startStoredRun(req([refOf(a)]));
    expect(runner.listRuns().map((r) => r.id)).toEqual([second.id, (await first).id]);
  });
});
