import { z } from 'zod';
import { CollectionProvenanceSchema } from './collections.js';
import { BoundedStringRecordSchema, HttpMethodSchema, TestCaseSchema, TestCategorySchema } from './domain.js';
import { ErrorCodeSchema } from './errors.js';

export const MAX_CASES_PER_OPERATION = 50;
export const MAX_DESIGN_WARNINGS = 100;
export const PAIRWISE_MAX_FACTORS = 5;
export const PAIRWISE_MAX_VALUES = 5;
/** Longest string the generator builds; spec-supplied length bounds above it derive no case. */
export const MAX_GENERATED_STRING_LENGTH = 4096;

export const GenerateTestsRequestSchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    operationId: z.string().min(1).max(256),
    categories: z.array(TestCategorySchema).min(1).max(4),
    environmentId: z.string().min(1).max(128),
  })
  .strict();
export type GenerateTestsRequest = z.infer<typeof GenerateTestsRequestSchema>;

export const DesignWarningCodeSchema = z.enum([
  'unsupported-keyword',
  'missing-constraint',
  'missing-value',
  'requires-review',
  'no-schema-assertion',
  'synthetic-pairwise',
  'pairwise-factors-capped',
  'environment-not-executable',
  'requires-auth',
  'unsupported-serialization',
  'body-not-mutated',
  'case-cap',
  'warnings-truncated',
  'case-rejected',
]);
export type DesignWarningCode = z.infer<typeof DesignWarningCodeSchema>;

export const DesignWarningSchema = z
  .object({
    code: DesignWarningCodeSchema,
    message: z.string(),
    path: z.string().optional(),
    caseId: z.string().optional(),
  })
  .strict();
export type DesignWarning = z.infer<typeof DesignWarningSchema>;

export const PairwiseReportSchema = z
  .object({
    source: z.enum(['documented', 'synthetic-fixture']),
    label: z.string(),
    factors: z.array(z.object({ name: z.string(), values: z.array(z.string()) })),
    /** Aligned with `factors`. */
    rows: z.array(z.array(z.string())),
    required: z.number().int().nonnegative(),
    covered: z.number().int().nonnegative(),
    missing: z.array(z.string()),
  })
  .strict();
export type PairwiseReport = z.infer<typeof PairwiseReportSchema>;

export const GenerateTestsResponseSchema = z
  .object({
    collectionId: z.string(),
    operationId: z.string(),
    environmentId: z.string(),
    dataClass: CollectionProvenanceSchema.shape.dataClass,
    cases: z.array(TestCaseSchema).max(MAX_CASES_PER_OPERATION),
    warnings: z.array(DesignWarningSchema).max(MAX_DESIGN_WARNINGS + 1),
    /** Present iff `pairwise` was requested. */
    pairwise: PairwiseReportSchema.optional(),
    truncated: z.boolean(),
  })
  .strict();
export type GenerateTestsResponse = z.infer<typeof GenerateTestsResponseSchema>;

export const MAX_OPERATIONS_PER_GENERATION = 100;
export const MAX_CASES_PER_GENERATION = 500;
export const GENERATION_TIME_BUDGET_MS = 5000;
export const MAX_WARNINGS_PER_OPERATION_RESULT = 20;

export const GenerationScopeSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('operations'),
      operationIds: z.array(z.string().min(1).max(256)).min(1).max(MAX_OPERATIONS_PER_GENERATION * 10),
    })
    .strict(),
  z.object({ kind: z.literal('tag'), tag: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal('collection') }).strict(),
]);
export type GenerationScope = z.infer<typeof GenerationScopeSchema>;

export const BaselineDataSchema = z
  .object({
    pathParams: BoundedStringRecordSchema.optional(),
    queryParams: BoundedStringRecordSchema.optional(),
    headers: BoundedStringRecordSchema.optional(),
  })
  .strict();
export type BaselineData = z.infer<typeof BaselineDataSchema>;

export const OperationOverrideSchema = z
  .object({
    operationId: z.string().min(1).max(256),
    categories: z.array(TestCategorySchema).min(1).max(4).optional(),
    baselineData: BaselineDataSchema.optional(),
  })
  .strict();
export type OperationOverride = z.infer<typeof OperationOverrideSchema>;

export const BulkGenerateTestsRequestSchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    environmentId: z.string().min(1).max(128),
    scope: GenerationScopeSchema,
    categories: z.array(TestCategorySchema).min(1).max(4),
    overrides: z.array(OperationOverrideSchema).max(100).optional(),
    /** Can only lower the server limits. */
    limits: z
      .object({
        maxOperations: z.number().int().min(1).max(MAX_OPERATIONS_PER_GENERATION).optional(),
        maxCases: z.number().int().min(1).max(MAX_CASES_PER_GENERATION).optional(),
      })
      .strict()
      .optional(),
    mergeMode: z.enum(['merge', 'replace-generated']).default('merge'),
  })
  .strict();
export type BulkGenerateTestsRequest = z.infer<typeof BulkGenerateTestsRequestSchema>;

/** Both members are strict, so `scope` versus `operationId` picks exactly one. */
export const GenerateTestsAnyRequestSchema = z.union([GenerateTestsRequestSchema, BulkGenerateTestsRequestSchema]);
export type GenerateTestsAnyRequest = z.infer<typeof GenerateTestsAnyRequestSchema>;

export const OperationGenerationStatusSchema = z.enum(['generated', 'no-applicable-cases', 'failed', 'deferred']);
export type OperationGenerationStatus = z.infer<typeof OperationGenerationStatusSchema>;

const count = z.number().int().nonnegative();
/** Same format as `TestCaseRecordIdSchema`; test-cases.ts imports this file, so it cannot be imported back. */
const recordId = z.string().regex(/^tcr_[0-9a-f]{16}$/);

export const OperationGenerationResultSchema = z
  .object({
    operationId: z.string(),
    method: HttpMethodSchema,
    path: z.string(),
    status: OperationGenerationStatusSchema,
    reason: z.string().optional(),
    generated: count,
    created: count,
    refreshed: count,
    unchanged: count,
    duplicates: count,
    keptModified: count,
    skippedDeleted: count,
    replaced: count,
    perCategory: z.record(TestCategorySchema, count),
    reviewRequired: count,
    truncated: z.boolean(),
    caseIds: z.array(recordId),
    warnings: z.array(DesignWarningSchema).max(MAX_WARNINGS_PER_OPERATION_RESULT + 1),
    pairwise: PairwiseReportSchema.optional(),
    error: z.object({ code: ErrorCodeSchema, message: z.string() }).strict().optional(),
  })
  .strict();
export type OperationGenerationResult = z.infer<typeof OperationGenerationResultSchema>;

export const BulkGenerateTestsResponseSchema = z
  .object({
    collectionId: z.string(),
    environmentId: z.string(),
    dataClass: CollectionProvenanceSchema.shape.dataClass,
    scope: GenerationScopeSchema,
    incomplete: z.boolean(),
    remainingOperationIds: z.array(z.string()),
    summary: z
      .object({
        selected: count,
        processed: count,
        withCases: count,
        withoutApplicable: count,
        failed: count,
        deferred: count,
        totalCases: count,
        created: count,
        duplicates: count,
        keptModified: count,
        reviewRequired: count,
        currentlyEligible: count.nullable(),
        perCategory: z.record(TestCategorySchema, count),
        durationMs: z.number().nonnegative(),
      })
      .strict(),
    operations: z.array(OperationGenerationResultSchema),
  })
  .strict();
export type BulkGenerateTestsResponse = z.infer<typeof BulkGenerateTestsResponseSchema>;
