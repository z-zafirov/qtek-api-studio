import {
  ExecuteRequestSchema,
  MAX_CASES_PER_RUN,
  RUN_TIMEOUT_MS,
  TestRunDetailSchema,
  type ApiCollection,
  type ApiOperation,
  type BlockDetail,
  type ExecuteRequest,
  type Precondition,
  type RunCaseSnapshot,
  type RunStoredTestsRequest,
  type RunSummary,
  type RunTestsRequest,
  type StoredTestCase,
  type TargetConfig,
  type TestCaseRef,
  type TestRunDetail,
  type TestRunResult,
} from '@studio/contracts';
import { randomBytes } from 'node:crypto';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import type { RequestExecutor } from '../execution/index.js';
import { buildReport } from '../reporting/index.js';
import type { SyntheticPairwiseFixture } from '../test-design/synthetic-fixture.js';
import { classifyCase, type CaseOutcome } from './classify.js';
import type { AuthManager } from '../security/auth-manager.js';
import type { AuthorizationPolicy } from '../security/authorization-policy.js';
import type { TestCaseService } from '../test-cases/service.js';
import { validateTestCaseDefinition } from '../test-cases/validate.js';
import { evaluateEligibility } from './eligibility.js';
import { prepareRun, type ProposalLookup } from './prepare.js';
import { createRunStore, type RunStore } from './store.js';
import { snapshotToPrepared, snapshotToStoredCase, toRunSnapshot, type RunnableCase } from './stored.js';

export interface TestRunnerDeps {
  /** The SAME instance `createApp` built: this module never creates an outbound path of its own. */
  executor: RequestExecutor;
  collections: Pick<CollectionStore, 'get'>;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
  /** Server-issued AI proposals; absent means only `designTests` output can run. */
  proposals?: ProposalLookup;
  /** Stored test cases; without it a stored run is refused. */
  testCases?: Pick<TestCaseService, 'get' | 'getRevision' | 'list'>;
  policy?: AuthorizationPolicy;
  auth?: Pick<AuthManager, 'resolve' | 'isTokenOperation' | 'profiles'>;
  runs?: RunStore;
  clock?: () => number;
  now?: () => Date;
  newRunId?: () => string;
  /** Test seam. */
  runTimeoutMs?: number;
}

export interface TestRunner {
  startTestRun(req: RunTestsRequest): Promise<TestRunDetail>;
  startStoredRun(req: RunStoredTestsRequest): Promise<TestRunDetail>;
  getRun(id: string): TestRunDetail | undefined;
  /** Newest first. */
  listRuns(): RunSummary[];
}


const refKey = (ref: TestCaseRef): string => `${ref.id}@${ref.revision}`;
const MAX_DETAILS = 20;

/** Stands in for an operation that is gone, so a blocked row still has a method and path. */
const missingOperation = (id: string): ApiOperation => ({
  id,
  method: 'GET',
  path: '',
  tags: [],
  deprecated: false,
  security: [],
  requiresAuth: false,
  securitySource: 'none',
  authOptional: false,
  parameters: [],
  responses: {},
});

interface StoredEntry {
  item: RunnableCase;
  /** Set when the case cannot run for a reason known before the first dispatch. */
  blocked?: BlockDetail[];
  preconditions: Precondition[];
}

const blockedStub = (ref: TestCaseRef, operation: ApiOperation, current: StoredTestCase | undefined, reason: BlockDetail): StoredEntry => ({
  item: {
    testCase: { id: ref.id, operationId: operation.id, category: current?.category ?? 'positive', request: { operationId: operation.id, environmentId: '', pathParams: {}, queryParams: {}, headers: {} }, assertions: [], requiresReview: false, rationale: '' },
    reviewed: false,
    intentionalFailure: false,
    operation,
    ref,
    ...(current === undefined ? {} : { name: current.name, origin: current.origin === 'manual' ? 'manual' as const : current.modified ? 'modified' as const : 'generated' as const }),
  },
  blocked: [reason],
  preconditions: [],
});


function designOf(cases: readonly StoredTestCase[]): NonNullable<Parameters<typeof buildReport>[0]['design']> {
  const withCases = new Set<string>();
  const withGenerated = new Set<string>();
  const storedCases = { generated: 0, manual: 0, modified: 0 };
  for (const c of cases) {
    withCases.add(c.operationId);
    if (c.origin === 'manual') storedCases.manual += 1;
    else {
      withGenerated.add(c.operationId);
      if (c.modified) storedCases.modified += 1;
      else storedCases.generated += 1;
    }
  }
  return { operationsWithCases: [...withCases].sort(), operationsWithGeneratedCases: [...withGenerated].sort(), storedCases };
}

/** Explicit field list: nothing the client sent beyond the case's own request reaches the executor. */
function toExecuteRequest(item: RunnableCase, collectionId: string, environmentId: string): ExecuteRequest {
  const { request } = item.testCase;
  const parsed = ExecuteRequestSchema.safeParse({
    collectionId,
    operationId: request.operationId,
    environmentId,
    pathParams: request.pathParams,
    queryParams: request.queryParams,
    headers: request.headers,
    ...(request.body === undefined ? {} : { body: request.body }),
    ...(request.credentialRef === undefined ? {} : { credentialRef: request.credentialRef }),
    ...(item.authIntent === undefined ? {} : { authIntent: item.authIntent }),
    ...(item.confirmed === undefined ? {} : { confirmStateChange: item.confirmed }),
  });
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_FAILED',
      'Case request is not executable',
      parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return parsed.data;
}

/** Test-suite runs: strictly sequential, no retries, one run at a time per process. */
export function createTestRunner(deps: TestRunnerDeps): TestRunner {
  const runs = deps.runs ?? createRunStore();
  const clock = deps.clock ?? ((): number => performance.now());
  const now = deps.now ?? ((): Date => new Date());
  const newRunId = deps.newRunId ?? ((): string => `run_${randomBytes(8).toString('hex')}`);
  const runTimeoutMs = deps.runTimeoutMs ?? RUN_TIMEOUT_MS;
  let inFlight = false;

  async function execute(item: RunnableCase, collectionId: string, environmentId: string, deadline: Promise<CaseOutcome>): Promise<{ outcome: CaseOutcome; dangling?: Promise<unknown> }> {
    let request: ExecuteRequest;
    try {
      request = toExecuteRequest(item, collectionId, environmentId);
    } catch (error) {
      return { outcome: { kind: 'refused', error } };
    }
    const call: Promise<CaseOutcome> = (async () => deps.executor.execute(request))().then(
      (result): CaseOutcome => ({ kind: 'result', result }),
      (error: unknown): CaseOutcome => ({ kind: 'refused', error }),
    );
    const outcome = await Promise.race([call, deadline]);
    return outcome.kind === 'timed-out' ? { outcome, dangling: call } : { outcome };
  }

  return {
    async startTestRun(req) {
      // Check-and-set is synchronous: no await between the guard and the lock.
      if (inFlight) throw new AppError(409, 'RUN_IN_PROGRESS', 'A test run is already in progress');
      const prepared = prepareRun({ request: req, collection: deps.collections.get(req.collectionId), registry: deps.registry,
        syntheticPairwise: deps.syntheticPairwise,
        ...(deps.proposals === undefined ? {} : { proposals: deps.proposals }),
      });
      inFlight = true;
      let dangling: Promise<unknown> | undefined;
      let timer: NodeJS.Timeout | undefined;
      try {
        const id = newRunId();
        const startedAt = now();
        const t0 = clock();
        let expired = false;
        const deadline = new Promise<CaseOutcome>((resolve) => {
          timer = setTimeout(() => {
            expired = true;
            resolve({ kind: 'timed-out' });
          }, runTimeoutMs);
        });

        const results: TestRunResult[] = [];
        let timedOut = false;
        for (const item of prepared.items) {
          const started = clock();
          let outcome: CaseOutcome;
          if (item.testCase.requiresReview && !item.reviewed) outcome = { kind: 'not-run', reason: 'not-reviewed' };
          else if (item.testCase.assertions.length === 0) outcome = { kind: 'not-run', reason: 'no-assertions' };
          else if (expired) outcome = { kind: 'not-run', reason: 'run-timeout' };
          else {
            const done = await execute(item, prepared.collection.id, prepared.environment.id, deadline);
            outcome = done.outcome;
            if (done.dangling !== undefined) dangling = done.dangling;
          }
          if (outcome.kind === 'timed-out' || (outcome.kind === 'not-run' && outcome.reason === 'run-timeout')) timedOut = true;
          results.push(classifyCase(item, outcome, Math.max(0, clock() - started), runTimeoutMs));
        }

        const durationMs = Math.max(0, clock() - t0);
        const report = buildReport({ results, durationMs, timedOut, collection: prepared.collection, environment: prepared.environment });
        const detail = TestRunDetailSchema.parse({
          id,
          results,
          passed: report.counts.passed,
          failed: report.counts.failed,
          errors: report.counts.errors,
          skipped: report.counts.skipped,
          collectionId: prepared.collection.id,
          environmentId: prepared.environment.id,
          status: timedOut ? 'timed-out' : 'completed',
          startedAt: startedAt.toISOString(),
          finishedAt: now().toISOString(),
          durationMs,
          limits: { maxCases: MAX_CASES_PER_RUN, runTimeoutMs, retries: 0, sequential: true },
          report,
        });
        return runs.save(detail);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        // After a timeout the abandoned call may still be on the wire; keep the lock until it settles.
        if (dangling === undefined) inFlight = false;
        else void dangling.then(() => (inFlight = false));
      }
    },

    async startStoredRun(req) {
      if (inFlight) throw new AppError(409, 'RUN_IN_PROGRESS', 'A test run is already in progress');
      const { testCases, policy, auth } = deps;
      if (testCases === undefined || policy === undefined || auth === undefined) {
        throw new AppError(400, 'VALIDATION_FAILED', 'Stored test cases are not available');
      }
      const collection = deps.collections.get(req.collectionId);
      if (collection === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection not found');
      const environment = deps.registry.find((t) => t.id === req.environmentId);
      if (environment === undefined) throw new AppError(400, 'UNKNOWN_ENVIRONMENT', 'Unknown environment');
      const requested = new Set(req.refs.map(refKey));
      const refused = req.confirmedStateChanges.flatMap((c, i) =>
        requested.has(refKey(c)) ? [] : [{ path: `confirmedStateChanges.${i}`, message: 'Confirmation names a case that is not in this run' }],
      );
      if (refused.length > 0) throw new AppError(400, 'VALIDATION_FAILED', 'Invalid test run request', refused.slice(0, MAX_DETAILS));

      const startedAt = now();
      const capturedAt = startedAt.toISOString();
      const operations = new Map(collection.operations.map((o) => [o.id, o]));
      const entries: StoredEntry[] = [];
      const foreign: { path: string; message: string }[] = [];
      req.refs.forEach((ref, i) => {
        const hit = testCases.getRevision(ref);
        if (hit === undefined) {
          let current: StoredTestCase | undefined;
          try {
            current = testCases.get(ref.id);
          } catch (err) {
            if (!(err instanceof AppError && err.status === 404)) throw err;
          }
          if (current !== undefined && current.collectionId !== req.collectionId) {
            foreign.push({ path: `refs.${i}`, message: 'Case does not belong to this collection' });
            return;
          }
          const operation = (current === undefined ? undefined : operations.get(current.operationId)) ?? missingOperation(current?.operationId ?? '');
          entries.push(
            current === undefined
              ? blockedStub(ref, operation, undefined, { reason: 'case-deleted', message: 'The case no longer exists' })
              : blockedStub(ref, operation, current, { reason: 'revision-changed', message: `The case is now at revision ${current.revision}` }),
          );
          return;
        }
        if (hit.collectionId !== req.collectionId) {
          foreign.push({ path: `refs.${i}`, message: 'Case does not belong to this collection' });
          return;
        }
        const operation = operations.get(hit.operationId);
        if (operation === undefined) {
          entries.push(blockedStub(ref, missingOperation(hit.operationId), hit, { reason: 'operation-missing', message: 'The operation no longer exists in the collection' }));
          return;
        }
        const snapshot = toRunSnapshot(hit, operation, capturedAt);
        const confirmed = req.confirmedStateChanges.some((c) => refKey(c) === refKey(ref));
        const item = snapshotToPrepared(snapshot, operation, req.environmentId, confirmed);
        const mismatch: BlockDetail[] = hit.request.environmentId === req.environmentId ? [] : [{ reason: 'environment-mismatch', message: 'The case was designed for another environment' }];
        entries.push({ item, preconditions: structuredClone(hit.preconditions), ...(mismatch.length === 0 ? {} : { blocked: mismatch }) });
      });
      if (foreign.length > 0) throw new AppError(400, 'VALIDATION_FAILED', 'Invalid test run request', foreign.slice(0, MAX_DETAILS));

      // Frozen before the first dispatch: a later edit or delete cannot reach what runs.
      const frozen = structuredClone(entries.map((e) => e.item.snapshot).filter((s): s is RunCaseSnapshot => s !== undefined));
      const frozenBy = new Map(frozen.map((s) => [refKey(s.ref), s]));
      for (const e of entries) {
        if (e.item.snapshot !== undefined) e.item = snapshotToPrepared(frozenBy.get(refKey(e.item.snapshot.ref)) as RunCaseSnapshot, e.item.operation, req.environmentId, e.item.confirmed === true);
      }
      const design = designOf(testCases.list({ collectionId: req.collectionId }).testCases);

      const eligibilityDeps = { policy, auth };
      const known = new Set(auth.profiles().map((p) => p.id));
      inFlight = true;
      let dangling: Promise<unknown> | undefined;
      let timer: NodeJS.Timeout | undefined;
      try {
        const id = newRunId();
        const t0 = clock();
        let expired = false;
        const deadline = new Promise<CaseOutcome>((resolve) => {
          timer = setTimeout(() => {
            expired = true;
            resolve({ kind: 'timed-out' });
          }, runTimeoutMs);
        });

        const results: TestRunResult[] = [];
        let timedOut = false;
        for (const entry of entries) {
          const { item } = entry;
          const started = clock();
          let outcome: CaseOutcome;
          if (entry.blocked !== undefined) outcome = { kind: 'blocked', reasons: entry.blocked };
          else if (expired) outcome = { kind: 'not-run', reason: 'run-timeout' };
          else {
            const snapshot = item.snapshot as RunCaseSnapshot;
            const current = deps.collections.get(req.collectionId);
            const reasons = recheck(snapshot, item.confirmed === true, entry.preconditions, current);
            if (reasons.length > 0) outcome = { kind: 'blocked', reasons };
            else {
              const done = await execute(item, req.collectionId, req.environmentId, deadline);
              outcome = done.outcome;
              if (done.dangling !== undefined) dangling = done.dangling;
            }
          }
          if (outcome.kind === 'timed-out' || (outcome.kind === 'not-run' && outcome.reason === 'run-timeout')) timedOut = true;
          results.push(classifyCase(item, outcome, Math.max(0, clock() - started), runTimeoutMs));
        }

        const durationMs = Math.max(0, clock() - t0);
        const report = buildReport({ results, durationMs, timedOut, collection, environment, snapshots: frozen, requested: req.refs.length, design });
        const detail = TestRunDetailSchema.parse({
          id,
          results,
          passed: report.counts.passed,
          failed: report.counts.failed,
          errors: report.counts.errors,
          skipped: report.counts.skipped,
          collectionId: collection.id,
          environmentId: environment.id,
          status: timedOut ? 'timed-out' : 'completed',
          startedAt: capturedAt,
          finishedAt: now().toISOString(),
          durationMs,
          limits: { maxCases: MAX_CASES_PER_RUN, runTimeoutMs, retries: 0, sequential: true },
          report,
          caseSnapshots: frozen,
          selection: { kind: 'stored', requested: req.refs.length },
          confirmedStateChanges: req.confirmedStateChanges,
        });
        return runs.save(detail);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (dangling === undefined) inFlight = false;
        else void dangling.then(() => (inFlight = false));
      }

      function recheck(snapshot: RunCaseSnapshot, confirmed: boolean, preconditions: Precondition[], current: ApiCollection | undefined): BlockDetail[] {
        if (current === undefined) return [{ reason: 'operation-missing', message: 'The collection no longer exists' }];
        const validation = validateTestCaseDefinition({
          collection: current,
          operationId: snapshot.operationId,
          draft: {
            authIntent: snapshot.authIntent,
            preconditions,
            assertions: snapshot.assertions,
            request: {
              operationId: snapshot.operationId,
              environmentId: req.environmentId,
              pathParams: snapshot.request.pathParams,
              queryParams: snapshot.request.queryParams,
              headers: snapshot.request.headers,
              ...(snapshot.request.body === undefined ? {} : { body: snapshot.request.body }),
              ...(snapshot.credentialRef === null ? {} : { credentialRef: snapshot.credentialRef }),
            },
          },
          registry: deps.registry,
          isKnownCredentialRef: (ref) => known.has(ref),
        });
        const eligibility = evaluateEligibility(
          { testCase: snapshotToStoredCase(snapshot, { collectionId: req.collectionId, environmentId: req.environmentId, preconditions, validation }), collection: current, environmentId: req.environmentId, registry: deps.registry, confirmed },
          eligibilityDeps,
        );
        const reasons = [...eligibility.reasons];
        if (eligibility.needsConfirmation && !confirmed) reasons.push({ reason: 'confirmation-required', message: 'State-changing requests need explicit confirmation' });
        return reasons;
      }
    },
    getRun: (id) => runs.get(id),
    listRuns: () =>
      runs
        .list()
        .reverse()
        .map((r) => ({
          id: r.id,
          collectionId: r.collectionId,
          environmentId: r.environmentId,
          status: r.status,
          startedAt: r.startedAt,
          finishedAt: r.finishedAt,
          counts: r.report.counts,
          passRate: r.report.passRate,
          ...(r.selection === undefined ? {} : { selection: r.selection }),
        })),
  };
}
