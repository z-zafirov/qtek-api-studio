import { z } from 'zod';
import { CollectionProvenanceSchema } from './collections.js';
import { TestCaseSchema, TestCategorySchema } from './domain.js';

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
