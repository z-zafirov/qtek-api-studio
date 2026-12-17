import type {
  ApiOperation,
  Precondition,
  RunCaseOrigin,
  RunCaseSnapshot,
  StoredTestCase,
  TestCaseRef,
  TestCaseValidation,
} from '@studio/contracts';
import { RunCaseSnapshotSchema, type AuthIntent } from '@studio/contracts';
import type { PreparedCase } from './prepare.js';

/** A `PreparedCase` that may carry what a stored-case run adds; a legacy inline case has none of the three. */
export interface RunnableCase extends PreparedCase {
  snapshot?: RunCaseSnapshot;
  /** Set when the case has no snapshot (a stale or deleted ref) so its result still names the ref. */
  ref?: TestCaseRef;
  name?: string;
  origin?: RunCaseOrigin;
  authIntent?: AuthIntent;
  confirmed?: boolean;
}

/**
 * Immutable copy of a stored case as it is about to run. Deep-cloned, so a later edit or delete of the stored case
 * cannot reach it. It names the credential reference only; the stored request cannot hold a secret value.
 * Origin is `manual`, `modified` (a generated case the user edited) or `generated`.
 */
export function toRunSnapshot(stored: StoredTestCase, operation: ApiOperation, capturedAt: string): RunCaseSnapshot {
  const { request } = stored;
  return RunCaseSnapshotSchema.parse(
    structuredClone({
      ref: { id: stored.id, revision: stored.revision },
      name: stored.name,
      origin: stored.origin === 'manual' ? 'manual' : stored.modified ? 'modified' : 'generated',
      category: stored.category,
      operationId: stored.operationId,
      method: operation.method,
      path: operation.path,
      reviewStatus: stored.reviewStatus,
      authIntent: stored.authIntent,
      credentialRef: request.credentialRef ?? null,
      request: {
        pathParams: request.pathParams,
        queryParams: request.queryParams,
        headers: request.headers,
        ...(request.body === undefined ? {} : { body: request.body }),
      },
      assertions: stored.assertions,
      capturedAt,
    }),
  );
}

export interface SnapshotContext {
  collectionId: string;
  environmentId: string;
  /** Not part of the snapshot contract; the runner keeps them beside it so validation can be recomputed. */
  preconditions: Precondition[];
  validation: TestCaseValidation;
}

/** Rebuilds the stored-case shape the eligibility check reads, from a snapshot plus the run's own context. */
export function snapshotToStoredCase(snapshot: RunCaseSnapshot, context: SnapshotContext): StoredTestCase {
  const { request } = snapshot;
  return {
    id: snapshot.ref.id,
    operationId: snapshot.operationId,
    category: snapshot.category,
    request: {
      operationId: snapshot.operationId,
      environmentId: context.environmentId,
      pathParams: { ...request.pathParams },
      queryParams: { ...request.queryParams },
      headers: { ...request.headers },
      ...(request.body === undefined ? {} : { body: structuredClone(request.body) }),
      ...(snapshot.credentialRef === null ? {} : { credentialRef: snapshot.credentialRef }),
    },
    assertions: structuredClone(snapshot.assertions),
    requiresReview: snapshot.reviewStatus !== 'not-required',
    rationale: '',
    collectionId: context.collectionId,
    name: snapshot.name,
    description: '',
    notes: '',
    origin: snapshot.origin === 'manual' ? 'manual' : 'generated',
    generation: null,
    duplicatedFrom: null,
    authIntent: snapshot.authIntent,
    preconditions: structuredClone(context.preconditions),
    reviewStatus: snapshot.reviewStatus,
    revision: snapshot.ref.revision,
    createdAt: snapshot.capturedAt,
    updatedAt: snapshot.capturedAt,
    approvedAt: null,
    approvedRevision: null,
    modified: snapshot.origin === 'modified',
    hasGeneratedBaseline: false,
    validation: context.validation,
  };
}

/** A snapshot as a `PreparedCase`, the shape the shared classifier and `toExecuteRequest` take. */
export function snapshotToPrepared(snapshot: RunCaseSnapshot, operation: ApiOperation, environmentId: string, confirmed: boolean): RunnableCase {
  const { request } = snapshot;
  return {
    testCase: {
      id: snapshot.ref.id,
      operationId: snapshot.operationId,
      category: snapshot.category,
      request: {
        operationId: snapshot.operationId,
        environmentId,
        pathParams: { ...request.pathParams },
        queryParams: { ...request.queryParams },
        headers: { ...request.headers },
        ...(request.body === undefined ? {} : { body: structuredClone(request.body) }),
        ...(snapshot.credentialRef === null ? {} : { credentialRef: snapshot.credentialRef }),
      },
      assertions: structuredClone(snapshot.assertions),
      requiresReview: false,
      rationale: '',
    },
    reviewed: true,
    intentionalFailure: false,
    operation,
    snapshot,
    authIntent: snapshot.authIntent,
    confirmed,
  };
}
