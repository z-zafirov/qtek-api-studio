import { z } from 'zod';

/** DRAFT (W0): frozen only after E2 contract handoff; changes go through docs/decisions.md */

export const HttpMethodSchema = z.enum(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']);
export type HttpMethod = z.infer<typeof HttpMethodSchema>;

/** How the executor treats credentials for one request. */
export const AuthIntentSchema = z.enum(['configured', 'none', 'synthetic-invalid']);
export type AuthIntent = z.infer<typeof AuthIntentSchema>;

/** JSON-safe, server-bounded schema fragment (cycles and excess depth are replaced by markers). */
export const JsonSchemaValueSchema = z.unknown();

export const ParameterLocationSchema = z.enum(['path', 'query', 'header', 'cookie']);
export type ParameterLocation = z.infer<typeof ParameterLocationSchema>;

export const ParameterSerializationSchema = z.object({
  style: z.string(),
  explode: z.boolean(),
  supported: z.boolean(),
});
export type ParameterSerialization = z.infer<typeof ParameterSerializationSchema>;

export const ParameterDefinitionSchema = z.object({
  name: z.string(),
  in: ParameterLocationSchema,
  required: z.boolean().default(false),
  description: z.string().optional(),
  deprecated: z.boolean().default(false),
  schema: JsonSchemaValueSchema.optional(),
  example: z.unknown().optional(),
  examples: z.record(z.string(), z.unknown()).optional(),
  // Conservative default: a parameter that never went through the generator cannot be executed silently.
  serialization: ParameterSerializationSchema.default({ style: 'form', explode: true, supported: false }),
});
export type ParameterDefinition = z.infer<typeof ParameterDefinitionSchema>;

export const MediaTypeDefinitionSchema = z.object({
  schema: JsonSchemaValueSchema.optional(),
  example: z.unknown().optional(),
  examples: z.record(z.string(), z.unknown()).optional(),
});
export type MediaTypeDefinition = z.infer<typeof MediaTypeDefinitionSchema>;

export const RequestSchemaSchema = z.object({
  required: z.boolean().default(false),
  description: z.string().optional(),
  content: z.record(z.string(), MediaTypeDefinitionSchema),
});
export type RequestSchema = z.infer<typeof RequestSchemaSchema>;

export const ResponseSchemaSchema = z.object({
  /** '200' | '4XX' | 'default' */
  statusCode: z.string(),
  description: z.string().optional(),
  content: z.record(z.string(), MediaTypeDefinitionSchema),
});
export type ResponseSchema = z.infer<typeof ResponseSchemaSchema>;

export const OAuthFlowSummarySchema = z
  .object({
    type: z.enum(['implicit', 'password', 'clientCredentials', 'authorizationCode']),
    authorizationUrl: z.string().optional(),
    tokenUrl: z.string().optional(),
    refreshUrl: z.string().optional(),
    scopes: z.array(z.object({ name: z.string(), description: z.string().optional() })),
  })
  .strict();
export type OAuthFlowSummary = z.infer<typeof OAuthFlowSummarySchema>;

export const SecuritySchemeSummarySchema = z.object({
  name: z.string(),
  type: z.enum(['http', 'apiKey', 'oauth2', 'openIdConnect', 'mutualTLS']),
  scheme: z.string().optional(),
  bearerFormat: z.string().optional(),
  in: z.enum(['query', 'header', 'cookie']).optional(),
  paramName: z.string().optional(),
  description: z.string().optional(),
  /** Documentation only: these URLs are never fetched and never join the destination registry. */
  flows: z.array(OAuthFlowSummarySchema).optional(),
  openIdConnectUrl: z.string().optional(),
});
export type SecuritySchemeSummary = z.infer<typeof SecuritySchemeSummarySchema>;

/** AND within `schemes`, OR across the array of requirements. */
export const SecurityRequirementSchema = z.object({
  schemes: z.array(z.object({ name: z.string(), scopes: z.array(z.string()) })),
});
export type SecurityRequirement = z.infer<typeof SecurityRequirementSchema>;

export const ApiOperationSchema = z.object({
  id: z.string(),
  originalOperationId: z.string().optional(),
  method: HttpMethodSchema,
  path: z.string(),
  summary: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).default([]),
  deprecated: z.boolean().default(false),
  security: z.array(SecurityRequirementSchema).default([]),
  requiresAuth: z.boolean().default(false),
  securitySource: z.enum(['operation', 'global', 'none']).default('none'),
  /** True when one alternative is `{}` and another is not empty. */
  authOptional: z.boolean().default(false),
  parameters: z.array(ParameterDefinitionSchema),
  requestSchema: RequestSchemaSchema.optional(),
  responses: z.record(z.string(), ResponseSchemaSchema),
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

export const SchemaDialectSchema = z.enum(['openapi-3.0', 'openapi-3.1']);
export type SchemaDialect = z.infer<typeof SchemaDialectSchema>;

export const AssertionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), expected: z.number().int() }),
  z.object({ type: z.literal('json-exists'), path: z.string() }),
  z.object({ type: z.literal('json-equals'), path: z.string(), expected: z.unknown() }),
  z.object({ type: z.literal('schema'), schema: z.unknown(), dialect: SchemaDialectSchema.optional() }),
]);
export type Assertion = z.infer<typeof AssertionSchema>;

export const TestCategorySchema = z.enum(['positive', 'negative', 'boundary', 'pairwise']);
export type TestCategory = z.infer<typeof TestCategorySchema>;

export const TestCaseSchema = z.object({
  id: z.string(),
  operationId: z.string(),
  category: TestCategorySchema,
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

export const BoundedStringRecordSchema = z
  .record(z.string().min(1).max(128), z.string().max(2048))
  .refine((r) => Object.keys(r).length <= 50, 'At most 50 entries');

/** W4 serializable request model: method and path are resolved from the stored operation, never from the client. */
export const ExecuteRequestSchema = ApiRequestSchema.extend({
  collectionId: z.string(),
  pathParams: BoundedStringRecordSchema,
  queryParams: BoundedStringRecordSchema,
  headers: BoundedStringRecordSchema.refine((r) => Object.keys(r).length <= 30, 'At most 30 headers'),
  /** Absent means `configured`. */
  authIntent: AuthIntentSchema.optional(),
  confirmStateChange: z.boolean().optional(),
}).strict();
export type ExecuteRequest = z.infer<typeof ExecuteRequestSchema>;

export const ResolvedRequestSchema = z.object({
  method: HttpMethodSchema,
  pathTemplate: z.string(),
  /** Final URL; never contains credentials. */
  url: z.string(),
  environmentId: z.string(),
  pathParams: z.record(z.string(), z.string()),
  queryParams: z.record(z.string(), z.string()),
  /** Safe user headers only; the injected credential header is never included. */
  headers: z.record(z.string(), z.string()),
  body: z.unknown().optional(),
  credentialRef: z.string().optional(),
});
export type ResolvedRequest = z.infer<typeof ResolvedRequestSchema>;

export const ResponseBodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('json'), value: z.unknown() }),
  z.object({ kind: z.literal('text'), value: z.string() }),
  z.object({ kind: z.literal('empty') }),
  z.object({ kind: z.literal('binary'), bytes: z.number().int().nonnegative() }),
]);
export type ResponseBody = z.infer<typeof ResponseBodySchema>;

export const ExecutionResultSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('response'),
    request: ResolvedRequestSchema,
    statusCode: z.number().int(),
    statusText: z.string(),
    durationMs: z.number().nonnegative(),
    contentType: z.string().nullable(),
    safeHeaders: z.record(z.string(), z.string()),
    body: ResponseBodySchema,
    redirectBlocked: z.object({ location: z.string().nullable() }).optional(),
  }),
  z.object({
    outcome: z.literal('transport-error'),
    request: ResolvedRequestSchema,
    durationMs: z.number().nonnegative(),
    error: z.object({
      code: z.enum(['TIMEOUT', 'CONNECTION_FAILED', 'RESPONSE_TOO_LARGE', 'TLS_ERROR']),
      message: z.string(),
    }),
  }),
]);
export type ExecutionResult = z.infer<typeof ExecutionResultSchema>;

export const CredentialListResponseSchema = z.object({ credentials: z.array(CredentialRefSummarySchema) }).strict();
export type CredentialListResponse = z.infer<typeof CredentialListResponseSchema>;
