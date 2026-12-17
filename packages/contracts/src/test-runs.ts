import { z } from 'zod';
import { CollectionProvenanceSchema } from './collections.js';
import { AssertionSchema, AuthIntentSchema, HttpMethodSchema, TestCaseSchema, TestCategorySchema, TestResultSchema, TestRunSchema } from './domain.js';
import { BlockReasonSchema, ErrorCodeSchema } from './errors.js';
import { TargetVerificationSchema } from './targets.js';
import {
  MAX_TEST_CASES_PER_COLLECTION,
  ReviewStatusSchema,
  TestCaseRefSchema,
} from './test-cases.js';

export const MAX_CASES_PER_RUN = 20;
export const RUN_TIMEOUT_MS = 60_000;
export const MAX_STORED_RUNS = 20;
/** Equals `MAX_TEST_CASES_PER_COLLECTION`: preflight may look at every stored case of a collection. */
export const MAX_PREFLIGHT_CASES = MAX_TEST_CASES_PER_COLLECTION;
export const MAX_RUN_BATCHES = 50;
/** Expected status of the server-authored CH-07 demo case; deliberately wrong so it fails visibly. */
export const INTENTIONAL_FAILURE_STATUS = 418;

export const RunIdSchema = z.string().regex(/^run_[0-9a-f]{16}$/);

export const RunCaseInputSchema = TestCaseSchema.extend({ reviewed: z.boolean().default(false) }).strict();
export type RunCaseInput = z.infer<typeof RunCaseInputSchema>;

export const RunTestsRequestSchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    environmentId: z.string().min(1).max(128),
    cases: z.array(RunCaseInputSchema).min(1).max(MAX_CASES_PER_RUN),
    includeIntentionalFailure: z.boolean().default(false),
  })
  .strict()
  .superRefine((req, ctx) => {
    const seen = new Set<string>();
    req.cases.forEach((c, index) => {
      if (seen.has(c.id)) ctx.addIssue({ code: 'custom', path: ['cases', index, 'id'], message: 'Duplicate case id' });
      seen.add(c.id);
    });
    if (req.cases.length + (req.includeIntentionalFailure ? 1 : 0) > MAX_CASES_PER_RUN) {
      ctx.addIssue({
        code: 'custom',
        path: ['cases'],
        message: `${req.cases.length + 1} cases selected; a run takes at most ${MAX_CASES_PER_RUN}`,
      });
    }
  });
export type RunTestsRequest = z.infer<typeof RunTestsRequestSchema>;

/** Run reasons: the auth/method block reasons plus the ones only a stored-case run can raise. */
export const RunBlockReasonSchema = z.union([
  BlockReasonSchema,
  z.enum([
    'not-approved',
    'no-assertions',
    'definition-invalid',
    'prerequisite-unresolved',
    'revision-changed',
    'case-deleted',
    'environment-mismatch',
    'operation-missing',
  ]),
]);
export type RunBlockReason = z.infer<typeof RunBlockReasonSchema>;

export const BlockDetailSchema = z.object({ reason: RunBlockReasonSchema, message: z.string().max(300) }).strict();
export type BlockDetail = z.infer<typeof BlockDetailSchema>;

export const EligibilityBucketSchema = z.enum([
  'review-required',
  'auth-blocked',
  'policy-blocked',
  'unresolved-precondition',
  'invalid',
  'stale',
]);
export type EligibilityBucket = z.infer<typeof EligibilityBucketSchema>;

/** Run stored `{id, revision}` refs. The route, not the schema, caps the count so the message can name it. */
export const RunStoredTestsRequestSchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    environmentId: z.string().min(1).max(128),
    refs: z.array(TestCaseRefSchema).min(1),
    confirmedStateChanges: z.array(TestCaseRefSchema).max(MAX_CASES_PER_RUN).default([]),
  })
  .strict()
  .superRefine((req, ctx) => {
    const seen = new Set<string>();
    req.refs.forEach((r, index) => {
      if (seen.has(r.id)) ctx.addIssue({ code: 'custom', path: ['refs', index, 'id'], message: 'Duplicate case id' });
      seen.add(r.id);
    });
    if (req.refs.length > MAX_CASES_PER_RUN) {
      ctx.addIssue({
        code: 'custom',
        path: ['refs'],
        message: `${req.refs.length} cases selected; a run takes at most ${MAX_CASES_PER_RUN}. Run them in batches from the preflight batch plan.`,
      });
    }
  });
export type RunStoredTestsRequest = z.infer<typeof RunStoredTestsRequestSchema>;

/** Both members are strict, so `cases` vs `refs` selects one and a body with both is refused. */
export const RunTestsAnyRequestSchema = z.union([RunTestsRequestSchema, RunStoredTestsRequestSchema]);
export type RunTestsAnyRequest = z.infer<typeof RunTestsAnyRequestSchema>;

/** Transport codes mirror `ExecutionResultSchema`; `RUN_TIMEOUT` is the overall run budget. */
export const RunErrorCodeSchema = z.union([
  ErrorCodeSchema,
  z.enum(['TIMEOUT', 'CONNECTION_FAILED', 'RESPONSE_TOO_LARGE', 'TLS_ERROR', 'RUN_TIMEOUT']),
]);
export type RunErrorCode = z.infer<typeof RunErrorCodeSchema>;

export const SkipReasonSchema = z.enum(['not-reviewed', 'no-assertions', 'unsupported-serialization', 'run-timeout', 'blocked']);
export type SkipReason = z.infer<typeof SkipReasonSchema>;

/** Metadata only: no response body values, no request headers, no credentials. */
export const RunEvidenceSchema = z
  .object({
    method: HttpMethodSchema,
    url: z.string(),
    statusCode: z.number().int().optional(),
    contentType: z.string().nullable(),
    safeHeaders: z.record(z.string(), z.string()),
    bodyKind: z.enum(['json', 'text', 'empty', 'binary', 'none']),
    redirectBlocked: z.boolean().optional(),
  })
  .strict();
export type RunEvidence = z.infer<typeof RunEvidenceSchema>;

export const RunCaseOriginSchema = z.enum(['generated', 'manual', 'modified', 'legacy']);
export type RunCaseOrigin = z.infer<typeof RunCaseOriginSchema>;

export const TestRunResultSchema = TestResultSchema.extend({
  category: TestCategorySchema,
  method: HttpMethodSchema,
  path: z.string(),
  reviewed: z.boolean(),
  intentionalFailure: z.boolean(),
  errorCode: RunErrorCodeSchema.optional(),
  skipReason: SkipReasonSchema.optional(),
  message: z.string().max(500).optional(),
  evidence: RunEvidenceSchema.optional(),
  caseRef: TestCaseRefSchema.optional(),
  name: z.string().max(120).optional(),
  origin: RunCaseOriginSchema.optional(),
  blockReasons: z.array(BlockDetailSchema).max(20).optional(),
  stateChanging: z.boolean().optional(),
}).strict();
export type TestRunResult = z.infer<typeof TestRunResultSchema>;

/** Immutable copy of what ran. It carries only the reference name of a credential, never its value. */
export const RunCaseSnapshotSchema = z
  .object({
    ref: TestCaseRefSchema,
    name: z.string().max(120),
    origin: RunCaseOriginSchema,
    category: TestCategorySchema,
    operationId: z.string(),
    method: HttpMethodSchema,
    path: z.string(),
    reviewStatus: ReviewStatusSchema,
    authIntent: AuthIntentSchema,
    credentialRef: z.string().nullable(),
    request: z
      .object({
        pathParams: z.record(z.string(), z.string()),
        queryParams: z.record(z.string(), z.string()),
        headers: z.record(z.string(), z.string()),
        body: z.unknown().optional(),
      })
      .strict(),
    assertions: z.array(AssertionSchema),
    capturedAt: z.iso.datetime(),
  })
  .strict();
export type RunCaseSnapshot = z.infer<typeof RunCaseSnapshotSchema>;

/** Same denominator as the run: passed + failed + errors. */
export const ReportGroupRowSchema = z
  .object({
    key: z.string(),
    total: z.number().int().nonnegative(),
    passed: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    errors: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    blocked: z.number().int().nonnegative(),
    passRate: z.number().min(0).max(1).nullable(),
  })
  .strict();
export type ReportGroupRow = z.infer<typeof ReportGroupRowSchema>;

export const OperationReportRowSchema = ReportGroupRowSchema.extend({
  operationId: z.string(),
  method: HttpMethodSchema,
  path: z.string(),
  tags: z.array(z.string()),
  executed: z.boolean(),
}).strict();
export type OperationReportRow = z.infer<typeof OperationReportRowSchema>;

export const RunReportSchema = z
  .object({
    counts: z
      .object({
        passed: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
        errors: z.number().int().nonnegative(),
        skipped: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
        /** Subset of `skipped`; `total` is unchanged. */
        blocked: z.number().int().nonnegative().optional(),
      })
      .strict(),
    /** Skipped results are excluded from the denominator. */
    passRate: z
      .object({
        numerator: z.number().int().nonnegative(),
        denominator: z.number().int().nonnegative(),
        value: z.number().min(0).max(1).nullable(),
      })
      .strict(),
    failedTests: z.number().int().nonnegative(),
    failedAssertions: z.number().int().nonnegative(),
    intentionalFailures: z.number().int().nonnegative(),
    durationMs: z.number().nonnegative(),
    timedOut: z.boolean(),
    operationCoverage: z
      .object({
        executed: z.number().int().nonnegative(),
        imported: z.number().int().nonnegative(),
        value: z.number().min(0).max(1).nullable(),
        executedOperationIds: z.array(z.string()),
        scope: z.literal('collection-imported-operations'),
        scopeLabel: z.string(),
      })
      .strict(),
    dataSource: z
      .object({
        kind: z.enum(['fallback', 'live']),
        label: z.string(),
        environmentId: z.string(),
        environmentLabel: z.string(),
      })
      .strict(),
    specSource: CollectionProvenanceSchema.shape.dataClass,
    selection: z
      .object({ requestedCases: z.number().int().nonnegative(), selectedOperations: z.number().int().nonnegative() })
      .strict()
      .optional(),
    byOrigin: z.array(ReportGroupRowSchema).optional(),
    byMethod: z.array(ReportGroupRowSchema).optional(),
    byTag: z.array(ReportGroupRowSchema).optional(),
    byCategory: z.array(ReportGroupRowSchema).optional(),
    byOperation: z.array(OperationReportRowSchema).optional(),
    blockReasons: z
      .array(z.object({ reason: RunBlockReasonSchema, count: z.number().int().nonnegative() }).strict())
      .optional(),
    /** Design coverage of stored cases. Never part of `operationCoverage`, which counts executed operations. */
    design: z
      .object({
        operationsWithCases: z.number().int().nonnegative(),
        operationsWithGeneratedCases: z.number().int().nonnegative(),
        storedCases: z
          .object({
            generated: z.number().int().nonnegative(),
            manual: z.number().int().nonnegative(),
            modified: z.number().int().nonnegative(),
          })
          .strict(),
        imported: z.number().int().nonnegative(),
        scope: z.literal('design-only-not-execution'),
        scopeLabel: z.string(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type RunReport = z.infer<typeof RunReportSchema>;

/** Extends the W0 `TestRun`, whose counts must equal `report.counts`. */
export const TestRunDetailSchema = TestRunSchema.extend({
  results: z.array(TestRunResultSchema).max(MAX_CASES_PER_RUN),
  collectionId: z.string(),
  environmentId: z.string(),
  status: z.enum(['completed', 'timed-out']),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  durationMs: z.number().nonnegative(),
  limits: z
    .object({
      maxCases: z.number().int().positive(),
      runTimeoutMs: z.number().int().positive(),
      retries: z.literal(0),
      sequential: z.literal(true),
    })
    .strict(),
  report: RunReportSchema,
  caseSnapshots: z.array(RunCaseSnapshotSchema).max(MAX_CASES_PER_RUN).optional(),
  selection: z
    .object({ kind: z.enum(['inline', 'stored']), requested: z.number().int().nonnegative() })
    .strict()
    .optional(),
  confirmedStateChanges: z.array(TestCaseRefSchema).max(MAX_CASES_PER_RUN).optional(),
}).strict();
export type TestRunDetail = z.infer<typeof TestRunDetailSchema>;

export const RunSummarySchema = z
  .object({
    id: RunIdSchema,
    collectionId: z.string(),
    environmentId: z.string(),
    status: z.enum(['completed', 'timed-out']),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    counts: RunReportSchema.shape.counts,
    passRate: RunReportSchema.shape.passRate,
    selection: TestRunDetailSchema.shape.selection,
  })
  .strict();
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const RunListResponseSchema = z
  .object({ runs: z.array(RunSummarySchema).max(MAX_STORED_RUNS), storage: z.literal('in-memory') })
  .strict();
export type RunListResponse = z.infer<typeof RunListResponseSchema>;

export const CaseEligibilitySchema = z
  .object({
    ref: TestCaseRefSchema,
    name: z.string().max(120),
    origin: RunCaseOriginSchema,
    operationId: z.string(),
    method: HttpMethodSchema,
    path: z.string(),
    category: TestCategorySchema,
    requiresAuth: z.boolean(),
    stateChanging: z.boolean(),
    /** No block remains. A missing state-change confirmation is not a block. */
    executable: z.boolean(),
    needsConfirmation: z.boolean(),
    buckets: z.array(EligibilityBucketSchema),
    reasons: z.array(BlockDetailSchema).max(20),
    credentialRef: z.string().nullable(),
    authIntent: AuthIntentSchema,
  })
  .strict();
export type CaseEligibility = z.infer<typeof CaseEligibilitySchema>;

export const PreflightRequestSchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    environmentId: z.string().min(1).max(128),
    selection: z.discriminatedUnion('kind', [
      z
        .object({ kind: z.literal('refs'), refs: z.array(TestCaseRefSchema).min(1).max(MAX_PREFLIGHT_CASES) })
        .strict(),
      z
        .object({
          kind: z.literal('all'),
          operationIds: z.array(z.string()).min(1).max(MAX_PREFLIGHT_CASES).optional(),
        })
        .strict(),
    ]),
  })
  .strict();
export type PreflightRequest = z.infer<typeof PreflightRequestSchema>;

export const BatchPlanSchema = z
  .object({
    required: z.boolean(),
    batchSize: z.literal(MAX_CASES_PER_RUN),
    batches: z.array(z.array(TestCaseRefSchema)).max(MAX_RUN_BATCHES),
    message: z.string(),
  })
  .strict();
export type BatchPlan = z.infer<typeof BatchPlanSchema>;

const count = z.number().int().nonnegative();

export const PreflightResponseSchema = z
  .object({
    collectionId: z.string(),
    environment: z
      .object({
        id: z.string(),
        label: z.string(),
        mode: z.string(),
        verification: TargetVerificationSchema,
        allowedMethods: z.array(HttpMethodSchema),
      })
      .strict(),
    storage: z.literal('in-memory'),
    summary: z
      .object({
        /** All stored cases of the collection, not only the selection. */
        total: count,
        selected: count,
        executable: count,
        reviewRequired: count,
        authBlocked: count,
        policyBlocked: count,
        unresolvedPrecondition: count,
        invalid: count,
        stale: count,
        protectedOps: count,
        stateChangingOps: count,
        stateChangingCases: count,
        /** Distinct credential reference names, or `'(none selected)'`. Never values. */
        missingCredentials: z.array(z.string()),
        missingApprovals: count,
      })
      .strict(),
    cases: z.array(CaseEligibilitySchema),
    eligibleRefs: z.array(TestCaseRefSchema),
    confirmationRequired: z.array(TestCaseRefSchema),
    limits: z
      .object({
        maxCasesPerRun: z.literal(MAX_CASES_PER_RUN),
        runTimeoutMs: z.number().int().positive(),
        maxStoredRuns: z.number().int().positive(),
        retries: z.literal(0),
        sequential: z.literal(true),
        maxBatches: z.number().int().positive(),
      })
      .strict(),
    batchPlan: BatchPlanSchema,
    warnings: z.array(z.string()).max(50),
  })
  .strict();
export type PreflightResponse = z.infer<typeof PreflightResponseSchema>;
