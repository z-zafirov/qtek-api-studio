import {
  ExecuteRequestSchema,
  MAX_CASES_PER_RUN,
  RUN_TIMEOUT_MS,
  TestRunDetailSchema,
  type ExecuteRequest,
  type RunTestsRequest,
  type TargetConfig,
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
import { prepareRun, type PreparedCase, type ProposalLookup } from './prepare.js';
import { createRunStore, type RunStore } from './store.js';

export interface TestRunnerDeps {
  /** The SAME instance `createApp` built: this module never creates an outbound path of its own. */
  executor: RequestExecutor;
  collections: Pick<CollectionStore, 'get'>;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
  /** Server-issued AI proposals; absent means only `designTests` output can run. */
  proposals?: ProposalLookup;
  runs?: RunStore;
  clock?: () => number;
  now?: () => Date;
  newRunId?: () => string;
  /** Test seam. */
  runTimeoutMs?: number;
}

export interface TestRunner {
  startTestRun(req: RunTestsRequest): Promise<TestRunDetail>;
  getRun(id: string): TestRunDetail | undefined;
}

/** Explicit field list: nothing the client sent beyond the case's own request reaches the executor. */
function toExecuteRequest(item: PreparedCase, collectionId: string, environmentId: string): ExecuteRequest {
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

  async function execute(item: PreparedCase, collectionId: string, environmentId: string, deadline: Promise<CaseOutcome>): Promise<{ outcome: CaseOutcome; dangling?: Promise<unknown> }> {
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
    getRun: (id) => runs.get(id),
  };
}
