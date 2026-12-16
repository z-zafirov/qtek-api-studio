import { z } from 'zod';

export const ErrorCodeSchema = z.enum([
  'NOT_FOUND',
  'INVALID_JSON',
  'PAYLOAD_TOO_LARGE',
  'VALIDATION_FAILED',
  'NOT_IMPLEMENTED',
  'DESTINATION_DENIED',
  'INTERNAL_ERROR',
  'SPEC_INVALID',
  'SPEC_UNSUPPORTED_VERSION',
  'EXTERNAL_REF_BLOCKED',
  'SPEC_DISCOVERY_FAILED',
  'UPSTREAM_FETCH_FAILED',
  'UNKNOWN_ENVIRONMENT',
  'CREDENTIAL_UNAVAILABLE',
  'UNSUPPORTED_SERIALIZATION',
  'RUN_IN_PROGRESS',
  'AI_DISABLED',
  'AI_UNAVAILABLE',
  'AI_OUTPUT_INVALID',
  'AUTHORIZATION_DENIED',
  'CONFIRMATION_REQUIRED',
  'PRECONDITION_UNRESOLVED',
  'AUTH_FAILED',
  'AUTH_CONFIG_INVALID',
  'REVISION_CONFLICT',
  'TEST_CASE_LIMIT',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

/** Why a request or operation is blocked. Lives here because the error envelope carries it. */
export const BlockReasonSchema = z.enum([
  'environment-unknown',
  'environment-disabled',
  'method-not-allowed',
  'no-authorization-rule',
  'profile-not-permitted',
  'resource-not-test-owned',
  'confirmation-required',
  'unresolved-precondition',
  'credential-missing',
  'profile-environment-mismatch',
  'not-authenticated',
  'credential-expired',
  'unsupported-scheme',
  'token-operation-reserved',
]);
export type BlockReason = z.infer<typeof BlockReasonSchema>;

export const ErrorEnvelopeSchema = z
  .object({
    error: z
      .object({
        code: ErrorCodeSchema,
        message: z.string(),
        reason: BlockReasonSchema.optional(),
        details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
      })
      .strict(),
  })
  .strict();
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;
