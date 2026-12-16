import { z } from 'zod';
import { AuthIntentSchema, HttpMethodSchema } from './domain.js';
import { BlockReasonSchema, ErrorCodeSchema } from './errors.js';
import { TargetVerificationSchema } from './targets.js';

export const CredentialProfileKindSchema = z.enum(['static-bearer', 'basic', 'token-acquisition']);
export type CredentialProfileKind = z.infer<typeof CredentialProfileKindSchema>;

/** The only injectable schemes; apiKey, oauth2 and openIdConnect are metadata only. */
export const AuthSchemeKindSchema = z.enum(['bearer', 'basic']);
export type AuthSchemeKind = z.infer<typeof AuthSchemeKindSchema>;

export const ApiIdentitySchema = z
  .object({ title: z.string().min(1).max(200), version: z.string().min(1).max(64) })
  .strict();
export type ApiIdentity = z.infer<typeof ApiIdentitySchema>;

export const CredentialProfileSummarySchema = z
  .object({
    id: z.string(),
    label: z.string(),
    kind: CredentialProfileKindSchema,
    scheme: AuthSchemeKindSchema,
    environmentId: z.string(),
    api: ApiIdentitySchema.optional(),
  })
  .strict();
export type CredentialProfileSummary = z.infer<typeof CredentialProfileSummarySchema>;

export const AuthProfilesResponseSchema = z.object({ profiles: z.array(CredentialProfileSummarySchema) });
export type AuthProfilesResponse = z.infer<typeof AuthProfilesResponseSchema>;

export const AuthStateSchema = z.enum([
  'not-configured',
  'ready',
  'not-authenticated',
  'authenticating',
  'authenticated',
  'expired',
  'error',
]);
export type AuthState = z.infer<typeof AuthStateSchema>;

export const AuthProfileStatusSchema = z
  .object({
    profileId: z.string(),
    label: z.string(),
    kind: CredentialProfileKindSchema,
    scheme: AuthSchemeKindSchema,
    environmentId: z.string(),
    origin: z.string().nullable(),
    verification: TargetVerificationSchema.nullable(),
    state: AuthStateSchema,
    tokenAvailable: z.boolean(),
    acquiredAt: z.string().datetime().optional(),
    expiresAt: z.string().datetime().optional(),
    configErrors: z.array(z.string()),
    lastError: z.object({ code: ErrorCodeSchema, message: z.string() }).strict().optional(),
  })
  .strict();
export type AuthProfileStatus = z.infer<typeof AuthProfileStatusSchema>;

export const AuthStatusResponseSchema = z.object({ statuses: z.array(AuthProfileStatusSchema) });
export type AuthStatusResponse = z.infer<typeof AuthStatusResponseSchema>;

/** The collection is required for `token-acquisition` profiles. */
export const AuthenticateRequestSchema = z
  .object({ profileId: z.string().min(1).max(64), collectionId: z.string().min(1).max(128).optional() })
  .strict();
export type AuthenticateRequest = z.infer<typeof AuthenticateRequestSchema>;

export const DisconnectRequestSchema = z.object({ profileId: z.string().min(1).max(64) }).strict();
export type DisconnectRequest = z.infer<typeof DisconnectRequestSchema>;

export const DisconnectResponseSchema = z.object({
  status: AuthProfileStatusSchema,
  remoteRevocation: z.literal('not-performed'),
});
export type DisconnectResponse = z.infer<typeof DisconnectResponseSchema>;

/** No wildcards: every operation is a concrete method and path. `anonymous` in credentialRefs means no credential. */
export const AuthorizationRuleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    environmentId: z.string(),
    api: ApiIdentitySchema,
    operations: z
      .array(z.object({ method: HttpMethodSchema, path: z.string().startsWith('/') }).strict())
      .min(1)
      .max(100),
    credentialRefs: z.array(z.string()).min(1),
    resourceScope: z
      .object({ pathParam: z.string(), idPrefix: z.string().min(3).max(64) })
      .strict()
      .optional(),
    note: z.string().max(500),
  })
  .strict();
export type AuthorizationRule = z.infer<typeof AuthorizationRuleSchema>;

export const OperationAuthCheckSchema = z
  .object({
    operationId: z.string(),
    method: HttpMethodSchema,
    path: z.string(),
    requiresAuth: z.boolean(),
    authOptional: z.boolean(),
    stateChanging: z.boolean(),
    schemes: z.array(z.string()),
    credentialRef: z.string().nullable(),
    authIntent: AuthIntentSchema,
    hasProfile: z.boolean(),
    authenticated: z.boolean(),
    authorized: z.boolean(),
    needsConfirmation: z.boolean(),
    blocked: z.array(z.object({ reason: BlockReasonSchema, message: z.string() })),
  })
  .strict();
export type OperationAuthCheck = z.infer<typeof OperationAuthCheckSchema>;

export const OperationAuthResponseSchema = z.object({
  collectionId: z.string(),
  environmentId: z.string(),
  credentialRef: z.string().nullable(),
  operations: z.array(OperationAuthCheckSchema),
});
export type OperationAuthResponse = z.infer<typeof OperationAuthResponseSchema>;
