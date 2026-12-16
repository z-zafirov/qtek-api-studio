import { z } from 'zod';

/** DRAFT (W0): frozen only after E2 contract handoff; changes go through docs/decisions.md */

export const HttpMethodSchema = z.enum(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']);
export type HttpMethod = z.infer<typeof HttpMethodSchema>;

export const ApiOperationSchema = z.object({
  id: z.string(),
  method: HttpMethodSchema,
  path: z.string(),
  parameters: z.array(
    z.object({
      name: z.string(),
      in: z.enum(['path', 'query', 'header']),
      required: z.boolean().optional(),
    }),
  ),
  requestSchema: z.unknown().optional(),
  responses: z.record(z.string(), z.unknown()),
});
export type ApiOperation = z.infer<typeof ApiOperationSchema>;

export const ApiRequestSchema = z.object({
  operationId: z.string(),
  environmentId: z.string(),
  pathParams: z.record(z.string(), z.string()),
  queryParams: z.record(z.string(), z.string()),
  headers: z.record(z.string(), z.string()),
  body: z.unknown().optional(),
  credentialRef: z.string().optional(),
});
export type ApiRequest = z.infer<typeof ApiRequestSchema>;

export const ApiResponseSchema = z.object({
  statusCode: z.number().int(),
  durationMs: z.number().nonnegative(),
  safeHeaders: z.record(z.string(), z.string()),
  redactedBody: z.unknown(),
  transportError: z.string().optional(),
});
export type ApiResponse = z.infer<typeof ApiResponseSchema>;

export const AssertionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), expected: z.number().int() }),
  z.object({ type: z.literal('json-exists'), path: z.string() }),
  z.object({ type: z.literal('json-equals'), path: z.string(), expected: z.unknown() }),
  z.object({ type: z.literal('schema'), schema: z.unknown() }),
]);
export type Assertion = z.infer<typeof AssertionSchema>;

export const TestCaseSchema = z.object({
  id: z.string(),
  operationId: z.string(),
  category: z.enum(['positive', 'negative', 'boundary', 'pairwise']),
  request: ApiRequestSchema,
  assertions: z.array(AssertionSchema),
  requiresReview: z.boolean(),
  rationale: z.string(),
});
export type TestCase = z.infer<typeof TestCaseSchema>;

export const TestResultSchema = z.object({
  testCaseId: z.string(),
  operationId: z.string(),
  verdict: z.enum(['passed', 'failed', 'error', 'skipped']),
  statusCode: z.number().int().optional(),
  durationMs: z.number().nonnegative(),
  assertionResults: z.array(z.object({ type: z.string(), passed: z.boolean(), message: z.string().optional() })),
});
export type TestResult = z.infer<typeof TestResultSchema>;

export const TestRunSchema = z.object({
  id: z.string(),
  results: z.array(TestResultSchema),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  errors: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});
export type TestRun = z.infer<typeof TestRunSchema>;

export const CredentialRefSummarySchema = z.object({ id: z.string(), label: z.string() }).strict();
export type CredentialRefSummary = z.infer<typeof CredentialRefSummarySchema>;
