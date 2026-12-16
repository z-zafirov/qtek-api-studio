import type {
  ApiCollection,
  BlockDetail,
  CaseEligibility,
  EligibilityBucket,
  HttpMethod,
  RunBlockReason,
  StoredTestCase,
  TargetConfig,
} from '@studio/contracts';
import type { AuthManager } from '../security/auth-manager.js';
import type { AuthorizationPolicy } from '../security/authorization-policy.js';
import { checkOperationAuth } from '../security/operation-auth.js';

export interface EligibilityInput {
  /** A current read from the repository (validation recomputed) or a run snapshot re-validated. */
  testCase: StoredTestCase;
  collection: ApiCollection;
  environmentId: string;
  registry: readonly TargetConfig[];
  /** Only the runner passes true, for a ref the caller confirmed. */
  confirmed?: boolean;
}

export interface EligibilityDeps {
  policy: AuthorizationPolicy;
  auth: Pick<AuthManager, 'resolve' | 'isTokenOperation' | 'profiles'>;
}

const SAFE_METHODS: ReadonlySet<HttpMethod> = new Set<HttpMethod>(['GET', 'HEAD', 'OPTIONS']);
const MAX_MESSAGE = 300;

export function isStateChanging(method: HttpMethod): boolean {
  return !SAFE_METHODS.has(method);
}

const AUTH_BLOCKED = new Set<RunBlockReason>([
  'credential-missing',
  'not-authenticated',
  'credential-expired',
  'profile-environment-mismatch',
  'unsupported-scheme',
]);

function bucketOf(reason: RunBlockReason): EligibilityBucket {
  if (AUTH_BLOCKED.has(reason)) return 'auth-blocked';
  if (reason === 'unresolved-precondition') return 'unresolved-precondition';
  return 'policy-blocked';
}

function originOf(testCase: StoredTestCase): CaseEligibility['origin'] {
  if (testCase.origin === 'manual') return 'manual';
  return testCase.modified ? 'modified' : 'generated';
}

/** Pure and server-side: reads only backend state, never a client flag. Every failing check adds a reason. */
export function evaluateEligibility(input: EligibilityInput, deps: EligibilityDeps): CaseEligibility {
  const { testCase, collection, environmentId, registry, confirmed } = input;
  const reasons: BlockDetail[] = [];
  const buckets: EligibilityBucket[] = [];
  const add = (reason: RunBlockReason, message: string, bucket: EligibilityBucket): void => {
    reasons.push({ reason, message: message.slice(0, MAX_MESSAGE) });
    if (!buckets.includes(bucket)) buckets.push(bucket);
  };

  const operation = collection.operations.find((o) => o.id === testCase.operationId);
  if (operation === undefined) add('operation-missing', 'The operation no longer exists in the collection', 'invalid');

  if (testCase.request.environmentId !== environmentId) {
    add('environment-mismatch', 'The case was designed for another environment', 'policy-blocked');
  }

  if (!testCase.validation.valid) add('definition-invalid', 'The case definition is invalid', 'invalid');
  if (testCase.validation.draft) {
    const first = testCase.validation.issues.find((i) => i.severity === 'prerequisite');
    add('prerequisite-unresolved', first?.message ?? 'A prerequisite is unresolved', 'unresolved-precondition');
  }

  if (testCase.reviewStatus !== 'approved' && testCase.reviewStatus !== 'not-required') {
    add('not-approved', 'The case has not been approved', 'review-required');
  }
  if (testCase.assertions.length === 0) add('no-assertions', 'The case has no assertions', 'review-required');

  let requiresAuth = false;
  let stateChanging = false;
  let needsConfirmation = false;
  let credentialRef: string | null = testCase.request.credentialRef ?? null;
  if (operation !== undefined) {
    const check = checkOperationAuth(
      {
        collection,
        operation,
        environment: registry.find((t) => t.id === environmentId),
        ...(testCase.request.credentialRef === undefined ? {} : { credentialRef: testCase.request.credentialRef }),
        authIntent: testCase.authIntent,
        confirmStateChange: confirmed === true,
        pathParams: testCase.request.pathParams,
        queryParams: testCase.request.queryParams,
        headers: testCase.request.headers,
      },
      deps,
    );
    for (const b of check.blocked) {
      if (b.reason !== 'confirmation-required') add(b.reason, b.message, bucketOf(b.reason));
    }
    requiresAuth = check.requiresAuth;
    stateChanging = check.stateChanging;
    needsConfirmation = check.stateChanging && confirmed !== true;
    credentialRef = check.credentialRef ?? credentialRef;
  }

  return {
    ref: { id: testCase.id, revision: testCase.revision },
    name: testCase.name,
    origin: originOf(testCase),
    operationId: testCase.operationId,
    method: operation?.method ?? 'GET',
    path: operation?.path ?? '',
    category: testCase.category,
    requiresAuth,
    stateChanging,
    executable: reasons.length === 0,
    needsConfirmation,
    buckets,
    reasons,
    credentialRef,
    authIntent: testCase.authIntent,
  };
}
