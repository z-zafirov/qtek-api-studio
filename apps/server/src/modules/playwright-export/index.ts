import {
  ExportPlaywrightResponseSchema,
  type ApiCollection,
  type ApprovedEnvironment,
  type ApiOperation,
  type ExportPlaywrightAnyRequest,
  type ExportStoredRequest,
  type StoredTestCase,
  type TestCaseRef,
  type ExportPlaywrightResponse,
  type ExportSetup,
  type TargetConfig,
} from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import type { TestCaseService } from '../test-cases/service.js';
import { checkOperationAuth, type OperationAuthDeps } from '../security/operation-auth.js';
import { prepareRun, type ProposalLookup } from '../test-runs/prepare.js';
import { snapshotToPrepared, toRunSnapshot } from '../test-runs/stored.js';
import type { SyntheticPairwiseFixture } from '../test-design/synthetic-fixture.js';
import { planCases, type CasePlan, type ExportItem, type ExportRun } from './plan.js';
import { renderSuite } from './render.js';
import { safeFilename, safeTitle } from './serialize.js';

/** The same policy and auth manager a run uses, so the export blocks exactly what a run would. */
export type ExportAuthDeps = OperationAuthDeps;

export type StoredExportSource = Pick<TestCaseService, 'getRevision' | 'get'>;

export interface ExportInput {
  request: ExportPlaywrightAnyRequest;
  collection: ApiCollection | undefined;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
  /** Server-issued AI proposals; a reviewed one exports, an unreviewed one becomes `test.skip` (D-30 (2)). */
  proposals?: ProposalLookup;
  /** Stored `{id, revision}` refs are read from here; a stored request without it is refused. */
  stored?: { refs: TestCaseRef[]; testCases: StoredExportSource };
  /** Required for a stored export. */
  authz?: ExportAuthDeps;
}

const MAX_WARNINGS = 100;
const MAX_WARNING_LENGTH = 500;
const DEPENDENCIES = ['@playwright/test@1.66.0', 'ajv@8.20.0'];

/** Every enabled registry entry with an origin; a disabled environment (for example `qacraft-charge`) is never embedded. */
export function approvedEnvironments(registry: readonly TargetConfig[]): ApprovedEnvironment[] {
  return registry.flatMap((t) =>
    t.status === 'enabled' && t.origin !== undefined ? [{ id: t.id, origin: t.origin, allowedMethods: [...t.allowedMethods], verification: t.verification }] : [],
  );
}

function clampWarnings(warnings: string[]): string[] {
  const clipped = warnings.map((w) => (w.length > MAX_WARNING_LENGTH ? `${w.slice(0, MAX_WARNING_LENGTH - 1)}…` : w));
  return clipped.length <= MAX_WARNINGS ? clipped : [...clipped.slice(0, MAX_WARNINGS - 1), `${clipped.length - MAX_WARNINGS + 1} more warnings omitted`];
}

function buildSetup(environmentId: string, filename: string, approved: ApprovedEnvironment[], needsToken: boolean): ExportSetup {
  const envVars: ExportSetup['envVars'] = [
    {
      name: 'STUDIO_ENVIRONMENT_ID',
      required: false,
      description: `Target environment. Default ${environmentId}. Approved ids: ${approved.map((a) => a.id).join(', ')}.`,
    },
  ];
  if (needsToken) {
    envVars.push({
      name: 'STUDIO_BEARER_TOKEN',
      required: true,
      description: 'Bearer token for operations that need authentication. Read from the environment; never stored in the file.',
    });
  }
  return {
    dependencies: DEPENDENCIES,
    envVars,
    command: `STUDIO_ENVIRONMENT_ID=${environmentId} npx playwright test ${filename}`,
    notes: [
      'The suite is API-only: no browser is needed.',
      'The target must be running. For the local fallback: PORT=3001 npm run dev.',
      'The CH-07 case fails by design (it expects status 418); it is a demonstration, not a Charge defect.',
      'Redirects are never followed: a 3xx answer is returned as the response.',
      'When STUDIO_BEARER_TOKEN is set, use the list or JSON reporter, not the HTML reporter: Playwright records request headers, including the token, in the HTML report and in traces of a failed call. The suite turns tracing off.',
    ],
  };
}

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

function renderResponse(run: ExportRun, cases: CasePlan[], warnings: string[], registry: readonly TargetConfig[]): ExportPlaywrightResponse {
  const approved = approvedEnvironments(registry);
  const filename = safeFilename(run.environment.id, run.collection.id);
  const credentialRefs = [...new Set(cases.flatMap((c) => (c.credentialRef === undefined || c.credentialRef === null ? [] : [c.credentialRef])))].sort();
  const source = renderSuite({
    header: { environmentId: run.environment.id, verification: run.environment.verification, ...(credentialRefs.length === 0 ? {} : { credentialRefs }) },
    runtime: {
      approved: Object.fromEntries(approved.map(({ id, ...rest }) => [id, rest])),
      defaultEnvironmentId: run.environment.id,
    },
    cases,
  });
  return ExportPlaywrightResponseSchema.parse({
    filename,
    source,
    environmentId: run.environment.id,
    dataSource: run.environment.verification === 'synthetic-fallback' ? 'fallback' : 'live',
    approvedEnvironments: approved,
    cases: cases.map((c) => ({
      caseId: c.caseId,
      operationId: c.operationId,
      title: safeTitle(c.title),
      method: c.method,
      pathTemplate: c.pathTemplate,
      status: c.status,
      ...(c.reason === undefined ? {} : { reason: c.reason }),
      intentionalFailure: c.intentionalFailure,
      requiresAuth: c.requiresAuth,
      assertions: c.assertions,
      ...(c.caseRef === undefined ? {} : { caseRef: c.caseRef, origin: c.origin, authIntent: c.authIntent, credentialRef: c.credentialRef ?? null }),
    })),
    warnings: clampWarnings(warnings),
    setup: buildSetup(
      run.environment.id,
      filename,
      approved,
      cases.some((c) => c.status === 'exported' && c.spec?.auth === 'bearer'),
    ),
  });
}

function storedItem(ref: TestCaseRef, hit: StoredTestCase | undefined, operation: ApiOperation, environmentId: string, preblocked: NonNullable<ExportItem['stored']>['preblocked']): ExportItem {
  const base: ExportItem =
    hit === undefined
      ? {
          testCase: { id: ref.id, operationId: operation.id, category: 'positive', request: { operationId: operation.id, environmentId, pathParams: {}, queryParams: {}, headers: {} }, assertions: [], requiresReview: false, rationale: '' },
          reviewed: false,
          intentionalFailure: false,
          operation,
        }
      : snapshotToPrepared(toRunSnapshot(hit, operation, hit.updatedAt), operation, environmentId, false);
  const origin = hit === undefined ? 'generated' : hit.origin === 'manual' ? 'manual' : hit.modified ? 'modified' : 'generated';
  return {
    ...base,
    stored: { ref, origin, authIntent: hit?.authIntent ?? 'configured', credentialRef: hit?.request.credentialRef ?? null, ...(preblocked === undefined ? {} : { preblocked }) },
  };
}

/**
 * Exports stored cases by `{id, revision}`. Nothing a W3 run would block is dropped: a stale or deleted ref, an invalid or
 * foreign-environment case and a missing operation become visible `blocked` rows. The review gate mirrors the run's skip.
 */
export function exportStored(
  req: ExportStoredRequest,
  deps: { collection: ApiCollection | undefined; registry: readonly TargetConfig[]; testCases: StoredExportSource; authz: ExportAuthDeps },
): ExportPlaywrightResponse {
  const { collection } = deps;
  if (collection === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection not found');
  const environment = deps.registry.find((t) => t.id === req.environmentId);
  if (environment === undefined) throw new AppError(400, 'UNKNOWN_ENVIRONMENT', 'Unknown environment');
  if (environment.status !== 'enabled' || environment.origin === undefined) throw new AppError(403, 'DESTINATION_DENIED', 'Environment is disabled');

  const operations = new Map(collection.operations.map((o) => [o.id, o]));
  const foreign: { path: string; message: string }[] = [];
  const items: ExportItem[] = [];
  req.refs.forEach((ref, i) => {
    const hit = deps.testCases.getRevision(ref);
    if (hit === undefined) {
      let current: StoredTestCase | undefined;
      try {
        current = deps.testCases.get(ref.id);
      } catch (err) {
        if (!(err instanceof AppError && err.status === 404)) throw err;
      }
      if (current !== undefined && current.collectionId !== req.collectionId) {
        foreign.push({ path: `refs.${i}`, message: 'Case does not belong to this collection' });
        return;
      }
      const operation = (current === undefined ? undefined : operations.get(current.operationId)) ?? missingOperation(current?.operationId ?? '');
      items.push(
        storedItem(ref, undefined, operation, req.environmentId, 
          current === undefined
            ? { reason: 'case-deleted', errorCode: 'CASE_DELETED', message: 'The case no longer exists' }
            : { reason: 'revision-changed', errorCode: 'REVISION_CHANGED', message: `The case is now at revision ${current.revision}` },
        ),
      );
      return;
    }
    if (hit.collectionId !== req.collectionId) {
      foreign.push({ path: `refs.${i}`, message: 'Case does not belong to this collection' });
      return;
    }
    const operation = operations.get(hit.operationId);
    const refusal: NonNullable<ExportItem['stored']>['preblocked'] =
      operation === undefined
        ? { reason: 'invalid-request', errorCode: 'OPERATION_MISSING', message: 'The operation no longer exists in the collection' }
        : hit.request.environmentId !== req.environmentId
          ? { reason: 'invalid-request', errorCode: 'ENVIRONMENT_MISMATCH', message: 'The case was designed for another environment' }
          : !hit.validation.valid || hit.validation.draft
            ? { reason: 'invalid-request', errorCode: 'DEFINITION_INVALID', message: 'The case definition is invalid or has an unresolved prerequisite' }
            : undefined;
    const item = storedItem(ref, hit, operation ?? missingOperation(hit.operationId), req.environmentId, refusal);
    if (item.stored !== undefined && operation !== undefined) {
      item.stored.authCheck = checkOperationAuth(
        {
          collection,
          operation,
          environment,
          ...(hit.request.credentialRef === undefined ? {} : { credentialRef: hit.request.credentialRef }),
          authIntent: hit.authIntent,
          pathParams: hit.request.pathParams,
          queryParams: hit.request.queryParams,
          headers: hit.request.headers,
        },
        deps.authz,
      );
    }
    const reviewed = hit.reviewStatus === 'approved' || hit.reviewStatus === 'not-required';
    items.push({ ...item, reviewed, testCase: { ...item.testCase, requiresReview: true } });
  });
  if (foreign.length > 0) throw new AppError(400, 'VALIDATION_FAILED', 'Invalid export request', foreign.slice(0, 20));

  const run: ExportRun = { collection, environment, items };
  const { cases, warnings } = planCases(run, deps.registry);
  return renderResponse(run, cases, warnings, deps.registry);
}

/**
 * Pure and deterministic. Reuses `prepareRun`, so only cases the server generated can be exported and every refusal
 * (404, 400, 403) is the one a run would give. Nothing is executed or stored, and no credential value is ever read.
 */
export function exportPlaywright(input: ExportInput): ExportPlaywrightResponse {
  const { request } = input;
  if ('refs' in request) {
    if (input.stored === undefined) throw new AppError(400, 'VALIDATION_FAILED', 'Stored test cases are not available');
    if (input.authz === undefined) throw new AppError(400, 'VALIDATION_FAILED', 'Stored test cases are not available');
    return exportStored(request, { collection: input.collection, registry: input.registry, testCases: input.stored.testCases, authz: input.authz });
  }
  const prepared = prepareRun({ ...input, request });
  const { cases, warnings } = planCases(prepared, input.registry);
  return renderResponse(prepared, cases, warnings, input.registry);
}
