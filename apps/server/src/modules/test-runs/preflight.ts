import {
  MAX_CASES_PER_RUN,
  MAX_RUN_BATCHES,
  MAX_STORED_RUNS,
  RUN_TIMEOUT_MS,
  type CaseEligibility,
  type EligibilityBucket,
  type PreflightRequest,
  type PreflightResponse,
  type StoredTestCase,
  type TargetConfig,
  type TestCaseRef,
} from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import type { AuthorizationPolicy } from '../security/authorization-policy.js';
import { toEnvironmentSummary } from '../security/targets.js';
import type { TestCaseService } from '../test-cases/service.js';
import { evaluateEligibility, type EligibilityDeps } from './eligibility.js';

export interface PreflightDeps {
  testCases: TestCaseService;
  collections: Pick<CollectionStore, 'get'>;
  registry: readonly TargetConfig[];
  policy: AuthorizationPolicy;
  auth: EligibilityDeps['auth'];
}

const NO_CREDENTIAL = '(none selected)';
const LIVE_WARNING = 'Live environment: state-changing cases stay denied unless an authorization rule allows them';
const STORAGE_WARNING = 'Storage is in memory; cases and runs are lost on restart';

const refKey = (ref: TestCaseRef): string => `${ref.id}@${ref.revision}`;

function staleEntry(ref: TestCaseRef, current: StoredTestCase | undefined, collectionOps: Map<string, { method: CaseEligibility['method']; path: string }>): CaseEligibility {
  const reason =
    current === undefined
      ? { reason: 'case-deleted' as const, message: 'Case no longer exists' }
      : {
          reason: 'revision-changed' as const,
          message: `Case changed since revision ${ref.revision} (now ${current.revision}); reload`,
        };
  const operation = current === undefined ? undefined : collectionOps.get(current.operationId);
  return {
    ref,
    name: current?.name ?? '(deleted case)',
    origin: current === undefined ? 'manual' : current.origin === 'manual' ? 'manual' : current.modified ? 'modified' : 'generated',
    operationId: current?.operationId ?? '',
    method: operation?.method ?? 'GET',
    path: operation?.path ?? '',
    category: current?.category ?? 'positive',
    requiresAuth: false,
    stateChanging: false,
    executable: false,
    needsConfirmation: false,
    buckets: ['stale'],
    reasons: [reason],
    credentialRef: null,
    authIntent: current?.authIntent ?? 'none',
  };
}

/** Pure read: resolves the selection to stored cases and evaluates each one. Nothing is sent upstream or stored. */
export function preflight(req: PreflightRequest, deps: PreflightDeps): PreflightResponse {
  const collection = deps.collections.get(req.collectionId);
  if (collection === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection not found');
  const environment = deps.registry.find((t) => t.id === req.environmentId);
  if (environment === undefined) throw new AppError(400, 'UNKNOWN_ENVIRONMENT', 'Unknown environment');

  const all = deps.testCases.list({ collectionId: req.collectionId }).testCases;
  const ops = new Map(collection.operations.map((o) => [o.id, { method: o.method, path: o.path }]));
  const eligibilityDeps: EligibilityDeps = { policy: deps.policy, auth: deps.auth };
  const evaluate = (testCase: StoredTestCase): CaseEligibility =>
    evaluateEligibility({ testCase, collection, environmentId: req.environmentId, registry: deps.registry }, eligibilityDeps);

  const cases: CaseEligibility[] = [];
  const selection = req.selection;
  if (selection.kind === 'all') {
    if (selection.operationIds !== undefined) {
      const unknown = selection.operationIds.some((id) => !ops.has(id));
      if (unknown) throw new AppError(400, 'VALIDATION_FAILED', 'Unknown or stale operation ids');
    }
    const wanted = selection.operationIds === undefined ? undefined : new Set(selection.operationIds);
    for (const testCase of all) {
      if (wanted === undefined || wanted.has(testCase.operationId)) cases.push(evaluate(testCase));
    }
  } else {
    const seen = new Set<string>();
    selection.refs.forEach((ref, i) => {
      if (seen.has(refKey(ref))) return;
      seen.add(refKey(ref));
      const hit = deps.testCases.getRevision(ref);
      let current = hit;
      if (current === undefined) {
        try {
          current = deps.testCases.get(ref.id);
        } catch (err) {
          if (!(err instanceof AppError && err.status === 404)) throw err;
        }
      }
      if (current !== undefined && current.collectionId !== req.collectionId) {
        throw new AppError(400, 'VALIDATION_FAILED', 'Case belongs to another collection', [
          { path: `selection.refs.${i}`, message: 'Case belongs to another collection' },
        ]);
      }
      cases.push(hit === undefined ? staleEntry(ref, current, ops) : evaluate(hit));
    });
  }

  const inBucket = (b: EligibilityBucket): number => cases.filter((c) => c.buckets.includes(b)).length;
  const eligible = cases.filter((c) => c.executable);
  const eligibleRefs = eligible.map((c) => c.ref);
  const confirmationRequired = eligible.filter((c) => c.needsConfirmation).map((c) => c.ref);
  const live = cases.filter((c) => !c.buckets.includes('stale'));
  const distinct = (pick: (c: CaseEligibility) => boolean): number =>
    new Set(live.filter(pick).map((c) => c.operationId)).size;
  const missing = cases.filter((c) => c.reasons.some((r) => r.reason === 'credential-missing'));
  const missingCredentials = [...new Set(missing.map((c) => c.credentialRef ?? NO_CREDENTIAL))];

  const batches: TestCaseRef[][] = [];
  for (let i = 0; i < eligibleRefs.length; i += MAX_CASES_PER_RUN) batches.push(eligibleRefs.slice(i, i + MAX_CASES_PER_RUN));
  const required = eligibleRefs.length > MAX_CASES_PER_RUN;
  const message = required
    ? `${eligibleRefs.length} eligible cases exceed the run limit of ${MAX_CASES_PER_RUN}; run ${batches.length} batches of at most ${MAX_CASES_PER_RUN}, one at a time`
    : `${eligibleRefs.length} eligible cases fit in one run`;

  const summary = toEnvironmentSummary(environment);
  const warnings: string[] = [];
  if (summary.mode === 'live' && live.some((c) => c.stateChanging)) warnings.push(LIVE_WARNING);
  warnings.push(STORAGE_WARNING);

  return {
    collectionId: req.collectionId,
    environment: {
      id: summary.id,
      label: summary.label,
      mode: summary.mode,
      verification: summary.verification,
      allowedMethods: summary.allowedMethods,
    },
    storage: 'in-memory',
    summary: {
      total: all.length,
      selected: cases.length,
      executable: eligible.length,
      reviewRequired: inBucket('review-required'),
      authBlocked: inBucket('auth-blocked'),
      policyBlocked: inBucket('policy-blocked'),
      unresolvedPrecondition: inBucket('unresolved-precondition'),
      invalid: inBucket('invalid'),
      stale: inBucket('stale'),
      protectedOps: distinct((c) => c.requiresAuth),
      stateChangingOps: distinct((c) => c.stateChanging),
      stateChangingCases: confirmationRequired.length,
      missingCredentials,
      missingApprovals: cases.filter((c) => c.reasons.some((r) => r.reason === 'not-approved')).length,
    },
    cases,
    eligibleRefs,
    confirmationRequired,
    limits: {
      maxCasesPerRun: MAX_CASES_PER_RUN,
      runTimeoutMs: RUN_TIMEOUT_MS,
      maxStoredRuns: MAX_STORED_RUNS,
      retries: 0,
      sequential: true,
      maxBatches: MAX_RUN_BATCHES,
    },
    batchPlan: { required, batchSize: MAX_CASES_PER_RUN, batches, message },
    warnings,
  };
}
