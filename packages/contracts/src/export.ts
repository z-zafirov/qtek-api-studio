import { z } from 'zod';
import { HttpMethodSchema } from './domain.js';
import { DataSourceSchema } from './modes.js';
import { RunTestsRequestSchema, type RunTestsRequest } from './test-runs.js';
import { TargetVerificationSchema } from './targets.js';

/** The export request is the run request (D-30): the same twin check, caps and review flags apply. */
export const ExportPlaywrightRequestSchema = RunTestsRequestSchema;
export type ExportPlaywrightRequest = RunTestsRequest;

export const ExportCaseStatusSchema = z.enum(['exported', 'skipped', 'blocked']);
export type ExportCaseStatus = z.infer<typeof ExportCaseStatusSchema>;

export const ExportReasonSchema = z.enum([
  'not-reviewed',
  'no-assertions',
  'unsupported-serialization',
  'invalid-request',
  'unsupported-method',
  'unserializable',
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
