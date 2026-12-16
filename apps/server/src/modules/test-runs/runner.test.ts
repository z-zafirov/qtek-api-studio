import type { ApiCollection, ExecuteRequest, ExecutionResult, RunCaseInput, TargetConfig, TestCase } from '@studio/contracts';
import { RunTestsRequestSchema, TestRunDetailSchema } from '@studio/contracts';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import type { RequestExecutor } from '../execution/index.js';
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
