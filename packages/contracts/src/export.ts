import { z } from 'zod';
import { AuthIntentSchema, HttpMethodSchema } from './domain.js';
import { DataSourceSchema } from './modes.js';
import { RunCaseOriginSchema, RunTestsRequestSchema, type RunTestsRequest } from './test-runs.js';
import { TestCaseRefSchema } from './test-cases.js';
import { TargetVerificationSchema } from './targets.js';

/** The export request is the run request (D-30): the same twin check, caps and review flags apply. */
export const ExportPlaywrightRequestSchema = RunTestsRequestSchema;
export type ExportPlaywrightRequest = RunTestsRequest;

/** Export stored `{id, revision}` refs; the server reads the case definitions. */
export const ExportStoredRequestSchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    environmentId: z.string().min(1).max(128),
    refs: z.array(TestCaseRefSchema).min(1).max(20),
  })
  .strict()
  .superRefine((req, ctx) => {
    const seen = new Set<string>();
    req.refs.forEach((r, index) => {
      if (seen.has(r.id)) ctx.addIssue({ code: 'custom', path: ['refs', index, 'id'], message: 'Duplicate case id' });
      seen.add(r.id);
    });
  });
export type ExportStoredRequest = z.infer<typeof ExportStoredRequestSchema>;

export const ExportPlaywrightAnyRequestSchema = z.union([ExportPlaywrightRequestSchema, ExportStoredRequestSchema]);
export type ExportPlaywrightAnyRequest = z.infer<typeof ExportPlaywrightAnyRequestSchema>;

export const ExportCaseStatusSchema = z.enum(['exported', 'skipped', 'blocked']);
export type ExportCaseStatus = z.infer<typeof ExportCaseStatusSchema>;

export const ExportReasonSchema = z.enum([
  'not-reviewed',
  'no-assertions',
  'unsupported-serialization',
  'invalid-request',
  'unsupported-method',
  'unserializable',
  'state-changing',
  'unresolved-variable',
  'auth-unsupported',
  'revision-changed',
  'case-deleted',
]);
export type ExportReason = z.infer<typeof ExportReasonSchema>;

export const ExportedAssertionSchema = z
  .object({
    type: z.enum(['status', 'json-exists', 'json-equals', 'schema']),
    mode: z.enum(['checked', 'recorded-failure']),
    note: z.string().max(300).optional(),
  })
  .strict();
export type ExportedAssertion = z.infer<typeof ExportedAssertionSchema>;

export const ExportCaseSchema = z
  .object({
    caseId: z.string(),
    operationId: z.string(),
    title: z.string().max(200),
    method: HttpMethodSchema,
    pathTemplate: z.string(),
    status: ExportCaseStatusSchema,
    reason: ExportReasonSchema.optional(),
    intentionalFailure: z.boolean(),
    requiresAuth: z.boolean(),
    assertions: z.array(ExportedAssertionSchema),
    caseRef: TestCaseRefSchema.optional(),
    origin: RunCaseOriginSchema.optional(),
    authIntent: AuthIntentSchema.optional(),
    /** The credential reference NAME only, never a token or any secret value. */
    credentialRef: z.string().nullable().optional(),
  })
  .strict();
export type ExportCase = z.infer<typeof ExportCaseSchema>;

export const ApprovedEnvironmentSchema = z
  .object({
    id: z.string(),
    origin: z.string(),
    allowedMethods: z.array(HttpMethodSchema),
    verification: TargetVerificationSchema,
  })
  .strict();
export type ApprovedEnvironment = z.infer<typeof ApprovedEnvironmentSchema>;

export const ExportSetupSchema = z
  .object({
    dependencies: z.array(z.string()),
    envVars: z.array(
      z
        .object({
          name: z.enum(['STUDIO_ENVIRONMENT_ID', 'STUDIO_BEARER_TOKEN']),
          required: z.boolean(),
          description: z.string(),
        })
        .strict(),
    ),
    command: z.string(),
    notes: z.array(z.string()),
  })
  .strict();
export type ExportSetup = z.infer<typeof ExportSetupSchema>;

export const ExportPlaywrightResponseSchema = z
  .object({
    filename: z.string().regex(/^[a-z0-9-]{1,80}\.spec\.ts$/),
    source: z.string(),
    environmentId: z.string(),
    dataSource: DataSourceSchema,
    approvedEnvironments: z.array(ApprovedEnvironmentSchema),
    cases: z.array(ExportCaseSchema),
    warnings: z.array(z.string().max(500)).max(100),
    setup: ExportSetupSchema,
  })
  .strict();
export type ExportPlaywrightResponse = z.infer<typeof ExportPlaywrightResponseSchema>;
