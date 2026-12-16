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
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorEnvelopeSchema = z
  .object({
    error: z
      .object({
        code: ErrorCodeSchema,
        message: z.string(),
        details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
      })
      .strict(),
  })
  .strict();
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;
