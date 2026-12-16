import { z } from 'zod';
import { CollectionProvenanceSchema } from './collections.js';
import { HttpMethodSchema, TestCaseSchema, TestCategorySchema, TestResultSchema, TestRunSchema } from './domain.js';
import { ErrorCodeSchema } from './errors.js';

export const MAX_CASES_PER_RUN = 20;
export const RUN_TIMEOUT_MS = 60_000;
export const MAX_STORED_RUNS = 20;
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
        message: `At most ${MAX_CASES_PER_RUN} cases per run, including the intentional-failure demo`,
      });
    }
  });
export type RunTestsRequest = z.infer<typeof RunTestsRequestSchema>;

/** Transport codes mirror `ExecutionResultSchema`; `RUN_TIMEOUT` is the overall run budget. */
export const RunErrorCodeSchema = z.union([
  ErrorCodeSchema,
  z.enum(['TIMEOUT', 'CONNECTION_FAILED', 'RESPONSE_TOO_LARGE', 'TLS_ERROR', 'RUN_TIMEOUT']),
]);
export type RunErrorCode = z.infer<typeof RunErrorCodeSchema>;

export const SkipReasonSchema = z.enum(['not-reviewed', 'no-assertions', 'unsupported-serialization', 'run-timeout']);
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
}).strict();
export type TestRunResult = z.infer<typeof TestRunResultSchema>;

export const RunReportSchema = z
  .object({
    counts: z
      .object({
        passed: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
        errors: z.number().int().nonnegative(),
        skipped: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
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
}).strict();
export type TestRunDetail = z.infer<typeof TestRunDetailSchema>;

/** `GET /api/runs`: identity, status and counts only; results, report and evidence stay on `/runs/:id`. */
export const RunSummarySchema = TestRunDetailSchema.pick({
  status: true,
  collectionId: true,
  environmentId: true,
  startedAt: true,
  finishedAt: true,
  passed: true,
  failed: true,
  errors: true,
  skipped: true,
})
  .extend({ id: RunIdSchema })
  .strict();
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const RunListResponseSchema = z.object({ runs: z.array(RunSummarySchema).max(MAX_STORED_RUNS) }).strict();
export type RunListResponse = z.infer<typeof RunListResponseSchema>;
