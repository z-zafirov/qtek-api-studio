import { z } from 'zod';
import { HttpMethodSchema, TestCaseSchema, TestCategorySchema } from './domain.js';
import { AiModeSchema } from './modes.js';
import { RunErrorCodeSchema, RunIdSchema, SkipReasonSchema } from './test-runs.js';

export const AI_MAX_PROPOSALS = 10;
export const AI_MAX_SUGGESTIONS = 20;
export const AI_MAX_SUGGESTION_LENGTH = 500;
export const AI_MAX_SUMMARY_LENGTH = 2000;
export const AI_MAX_CONTEXT_TEXT = 200;
export const AI_MAX_ASSERTION_MESSAGE = 300;
export const AI_MAX_CONTEXT_PARAMETERS = 50;
export const AI_MAX_REJECTED_REASON = 300;
export const MAX_STORED_AI_PROPOSALS = 200;
export const AI_PROVIDER_TIMEOUT_MS = 10_000;

export const AiActionSchema = z.enum(['failure-analysis', 'coverage-suggestions']);
export type AiAction = z.infer<typeof AiActionSchema>;

export const AiModeLabelSchema = z.enum(['MOCK', 'LIVE', 'DISABLED']);
export type AiModeLabel = z.infer<typeof AiModeLabelSchema>;

export const AiStatusResponseSchema = z
  .object({
    mode: AiModeSchema,
    label: AiModeLabelSchema,
    /** False for disabled and for a refused live mode. */
    available: z.boolean(),
    provider: z.object({ id: z.string(), label: z.string() }).strict().nullable(),
    actions: z.array(AiActionSchema),
    limitations: z.array(z.string()),
  })
  .strict();
export type AiStatusResponse = z.infer<typeof AiStatusResponseSchema>;

/** Ids only: the server builds the context from its own stores, so the client cannot inject fields into it. */
export const AiAssistRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('failure-analysis'), runId: RunIdSchema, testCaseId: z.string().min(1).max(128) }).strict(),
  z
    .object({
      action: z.literal('coverage-suggestions'),
      collectionId: z.string().min(1).max(128),
      operationId: z.string().min(1).max(128),
      environmentId: z.string().min(1).max(128),
    })
    .strict(),
]);
export type AiAssistRequest = z.infer<typeof AiAssistRequestSchema>;

const ConstraintValueSchema = z.union([z.string().max(100), z.number(), z.boolean()]);

/** Only keys named here can reach a provider: header and cookie parameters, examples and defaults have no field. */
export const AiParameterContextSchema = z
  .object({
    name: z.string().max(128),
    in: z.enum(['path', 'query']),
    required: z.boolean(),
    constraints: z
      .object({
        type: z.string().max(32).optional(),
        enum: z.array(ConstraintValueSchema).max(20).optional(),
        minimum: z.number().optional(),
        maximum: z.number().optional(),
        exclusiveMinimum: z.union([z.number(), z.boolean()]).optional(),
        exclusiveMaximum: z.union([z.number(), z.boolean()]).optional(),
        minLength: z.number().optional(),
        maxLength: z.number().optional(),
        format: z.string().max(64).optional(),
        pattern: z.string().max(200).optional(),
      })
      .strict(),
  })
  .strict();
export type AiParameterContext = z.infer<typeof AiParameterContextSchema>;

export const AiOperationContextSchema = z
  .object({
    operationId: z.string().max(256),
    method: HttpMethodSchema,
    path: z.string().max(2048),
    summary: z.string().max(AI_MAX_CONTEXT_TEXT).optional(),
    requiresAuth: z.boolean(),
    hasRequestBody: z.boolean(),
    parameters: z.array(AiParameterContextSchema).max(AI_MAX_CONTEXT_PARAMETERS),
    documentedStatusCodes: z.array(z.number().int()).max(20),
  })
  .strict();
export type AiOperationContext = z.infer<typeof AiOperationContextSchema>;

export const AiContextSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('coverage-suggestions'),
      environmentId: z.string().max(128),
      operation: AiOperationContextSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('failure-analysis'),
      operation: z
        .object({ method: HttpMethodSchema, path: z.string().max(2048), summary: z.string().max(AI_MAX_CONTEXT_TEXT).optional() })
        .strict(),
      result: z
        .object({
          testCaseId: z.string().max(128),
          category: TestCategorySchema,
          verdict: z.enum(['passed', 'failed', 'error', 'skipped']),
          statusCode: z.number().int().optional(),
          errorClassification: RunErrorCodeSchema.optional(),
          skipReason: SkipReasonSchema.optional(),
          intentionalFailure: z.boolean(),
          assertions: z
            .array(
              z
                .object({ type: z.string().max(32), passed: z.boolean(), message: z.string().max(AI_MAX_ASSERTION_MESSAGE).optional() })
                .strict(),
            )
            .max(20),
        })
        .strict(),
    })
    .strict(),
]);
export type AiContext = z.infer<typeof AiContextSchema>;

/** An AI proposal is always a `TestCase` that needs review. */
export const AiProposedTestSchema = TestCaseSchema.extend({ requiresReview: z.literal(true) });
export type AiProposedTest = z.infer<typeof AiProposedTestSchema>;

export const AiRejectedProposalSchema = z
  .object({ index: z.number().int().nonnegative(), reason: z.string().max(AI_MAX_REJECTED_REASON) })
  .strict();
export type AiRejectedProposal = z.infer<typeof AiRejectedProposalSchema>;

export const AiAssistResponseSchema = z
  .object({
    action: AiActionSchema,
    mode: z.enum(['mock', 'live']),
    label: z.enum(['MOCK', 'LIVE']),
    /** Exactly what was sent to the provider. */
    context: AiContextSchema,
    summary: z.string().max(AI_MAX_SUMMARY_LENGTH),
    suggestions: z.array(z.string().max(AI_MAX_SUGGESTION_LENGTH)).max(AI_MAX_SUGGESTIONS),
    proposedTests: z.array(AiProposedTestSchema).max(AI_MAX_PROPOSALS),
    rejected: z.array(AiRejectedProposalSchema).max(AI_MAX_PROPOSALS),
  })
  .strict();
export type AiAssistResponse = z.infer<typeof AiAssistResponseSchema>;

export const AiContextPreviewResponseSchema = z
  .object({ mode: AiModeSchema, label: AiModeLabelSchema, context: AiContextSchema })
  .strict();
export type AiContextPreviewResponse = z.infer<typeof AiContextPreviewResponseSchema>;
