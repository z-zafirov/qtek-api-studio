import { z } from 'zod';
import {
  AssertionSchema,
  AuthIntentSchema,
  BoundedStringRecordSchema,
  TestCaseSchema,
  TestCategorySchema,
} from './domain.js';
import { PairwiseReportSchema } from './test-design.js';

export const MAX_STORED_TEST_CASES = 2000;
export const MAX_TEST_CASES_PER_COLLECTION = 1000;
export const MAX_ASSERTIONS_PER_CASE = 20;
export const MAX_PRECONDITIONS_PER_CASE = 10;
/** Length of the JSON text of a case body. */
export const MAX_CASE_BODY_BYTES = 65536;
export const MAX_TEST_CASE_NAME_LENGTH = 120;
/** Applies to description and notes. */
export const MAX_TEST_CASE_TEXT_LENGTH = 2000;
export const MAX_JSON_EQUALS_EXPECTED_BYTES = 4096;
export const MAX_VALIDATION_ISSUES = 50;

/** Server-issued; distinct from generator ids (`tc_…`), which become `generation.generatedCaseId`. */
export const TestCaseRecordIdSchema = z.string().regex(/^tcr_[0-9a-f]{16}$/);
export type TestCaseRecordId = z.infer<typeof TestCaseRecordIdSchema>;

export const TestCaseRefSchema = z.object({ id: TestCaseRecordIdSchema, revision: z.number().int().min(1) }).strict();
export type TestCaseRef = z.infer<typeof TestCaseRefSchema>;

export const TestCaseOriginSchema = z.enum(['manual', 'generated']);
export type TestCaseOrigin = z.infer<typeof TestCaseOriginSchema>;

/** `not-required` only for an untouched generated case whose generator flag was `requiresReview: false`. */
export const ReviewStatusSchema = z.enum(['review-required', 'approved', 'not-required']);
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;

export { AuthIntentSchema };

export const GenerationSourceSchema = z
  .object({
    kind: z.enum(['designer', 'ai-proposal']),
    /** `tc_…` or `ai_…`. */
    generatedCaseId: z.string(),
    environmentId: z.string(),
    categories: z.array(TestCategorySchema),
    generatedAt: z.string().datetime(),
    pairwiseRow: z.array(z.string()).optional(),
  })
  .strict();
export type GenerationSource = z.infer<typeof GenerationSourceSchema>;

export const PreconditionSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,32}$/),
    kind: z.enum(['resource', 'data', 'other']),
    description: z.string().min(1).max(500),
    satisfied: z.boolean(),
    cleanup: z.string().max(500).optional(),
  })
  .strict();
export type Precondition = z.infer<typeof PreconditionSchema>;

export const TestCaseIssueCodeSchema = z.enum([
  'unknown-operation',
  'operation-mismatch',
  'unknown-environment',
  'unknown-parameter',
  'unsupported-serialization',
  'invalid-header',
  'body-not-accepted',
  'body-too-large',
  'invalid-assertion',
  'schema-not-assertable',
  'server-managed-header',
  'credential-in-request',
  'secret-value',
  'credential-with-no-auth-intent',
  'invalid-credential-ref',
  'missing-required',
  'violates-constraint',
  'unresolved-variable',
  'empty-path-value',
  'precondition-unsatisfied',
  'credential-ref-missing',
  'credential-ref-unknown',
  'environment-disabled',
  'no-assertions',
]);
export type TestCaseIssueCode = z.infer<typeof TestCaseIssueCodeSchema>;

export const TestCaseIssueSchema = z
  .object({
    severity: z.enum(['error', 'unsafe', 'intentional-invalid', 'prerequisite']),
    code: TestCaseIssueCodeSchema,
    path: z.string(),
    message: z.string(),
  })
  .strict();
export type TestCaseIssue = z.infer<typeof TestCaseIssueSchema>;

export const TestCaseValidationSchema = z
  .object({
    /** No `error` or `unsafe` issue. */
    valid: z.boolean(),
    /** At least one `prerequisite` issue. */
    draft: z.boolean(),
    issues: z.array(TestCaseIssueSchema).max(MAX_VALIDATION_ISSUES),
  })
  .strict();
export type TestCaseValidation = z.infer<typeof TestCaseValidationSchema>;

export const TestCaseRequestInputSchema = z
  .object({
    environmentId: z.string().min(1).max(128),
    pathParams: BoundedStringRecordSchema,
    queryParams: BoundedStringRecordSchema,
    headers: BoundedStringRecordSchema.refine((r) => Object.keys(r).length <= 30, 'At most 30 headers'),
    body: z.unknown().optional(),
    credentialRef: z.string().min(1).max(128).optional(),
  })
  .strict();
export type TestCaseRequestInput = z.infer<typeof TestCaseRequestInputSchema>;

/** What a client may write. Review state, origin and revision are server-owned. */
export const TestCaseDraftSchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    operationId: z.string().min(1).max(256),
    category: TestCategorySchema,
    name: z.string().min(1).max(MAX_TEST_CASE_NAME_LENGTH),
    description: z.string().max(MAX_TEST_CASE_TEXT_LENGTH).optional(),
    notes: z.string().max(MAX_TEST_CASE_TEXT_LENGTH).optional(),
    request: TestCaseRequestInputSchema,
    authIntent: AuthIntentSchema,
    preconditions: z.array(PreconditionSchema).max(MAX_PRECONDITIONS_PER_CASE).default([]),
    assertions: z.array(AssertionSchema).max(MAX_ASSERTIONS_PER_CASE),
  })
  .strict();
export type TestCaseDraft = z.infer<typeof TestCaseDraftSchema>;

export const TestCaseUpdateRequestSchema = z
  .object({
    expectedRevision: z.number().int().min(1),
    // `preconditions` is re-declared without its default: a partial would otherwise fill `[]` into empty changes.
    changes: TestCaseDraftSchema.omit({ collectionId: true })
      .extend({ preconditions: z.array(PreconditionSchema).max(MAX_PRECONDITIONS_PER_CASE) })
      .partial()
      .strict()
      .refine((c) => Object.keys(c).length >= 1, 'At least one change is required'),
  })
  .strict();
export type TestCaseUpdateRequest = z.infer<typeof TestCaseUpdateRequestSchema>;

export const TestCaseRevisionRequestSchema = z.object({ expectedRevision: z.number().int().min(1) }).strict();
export type TestCaseRevisionRequest = z.infer<typeof TestCaseRevisionRequestSchema>;

/** Non-strict extension of `TestCaseSchema`, which stays unchanged. Invariant: `requiresReview === (reviewStatus !== 'not-required')`. */
export const StoredTestCaseSchema = TestCaseSchema.extend({
  id: TestCaseRecordIdSchema,
  collectionId: z.string(),
  name: z.string(),
  description: z.string(),
  notes: z.string(),
  origin: TestCaseOriginSchema,
  generation: GenerationSourceSchema.nullable(),
  duplicatedFrom: TestCaseRefSchema.nullable(),
  authIntent: AuthIntentSchema,
  preconditions: z.array(PreconditionSchema),
  reviewStatus: ReviewStatusSchema,
  revision: z.number().int().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  approvedAt: z.string().datetime().nullable(),
  approvedRevision: z.number().int().nullable(),
  modified: z.boolean(),
  hasGeneratedBaseline: z.boolean(),
  validation: TestCaseValidationSchema,
});
export type StoredTestCase = z.infer<typeof StoredTestCaseSchema>;

export const GenerationRecordSchema = z
  .object({
    collectionId: z.string(),
    environmentId: z.string(),
    operationId: z.string(),
    categories: z.array(TestCategorySchema),
    generatedAt: z.string().datetime(),
    generatedCases: z.number().int().nonnegative(),
    modifiedCases: z.number().int().nonnegative(),
    pairwise: PairwiseReportSchema.optional(),
    stale: z.boolean(),
  })
  .strict();
export type GenerationRecord = z.infer<typeof GenerationRecordSchema>;

export const TestCaseListQuerySchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    operationId: z.string().min(1).max(256).optional(),
    environmentId: z.string().min(1).max(128).optional(),
  })
  .strict();
export type TestCaseListQuery = z.infer<typeof TestCaseListQuerySchema>;

export const TestCaseListResponseSchema = z
  .object({
    collectionId: z.string(),
    storage: z.literal('in-memory'),
    total: z.number().int().nonnegative(),
    testCases: z.array(StoredTestCaseSchema),
    generation: z.array(GenerationRecordSchema),
  })
  .strict();
export type TestCaseListResponse = z.infer<typeof TestCaseListResponseSchema>;

export const TestCaseResponseSchema = z.object({ testCase: StoredTestCaseSchema }).strict();
export type TestCaseResponse = z.infer<typeof TestCaseResponseSchema>;

export const TestCaseValidateResponseSchema = z.object({ validation: TestCaseValidationSchema }).strict();
export type TestCaseValidateResponse = z.infer<typeof TestCaseValidateResponseSchema>;

export const TestCaseDeleteResponseSchema = z
  .object({ id: TestCaseRecordIdSchema, revision: z.number().int().min(1), deleted: z.literal(true) })
  .strict();
export type TestCaseDeleteResponse = z.infer<typeof TestCaseDeleteResponseSchema>;
