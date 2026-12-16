import {
  AuthProfileStatusSchema,
  AuthProfilesResponseSchema,
  AuthStatusResponseSchema,
  AuthenticateRequestSchema,
  AuthIntentSchema,
  DisconnectRequestSchema,
  DisconnectResponseSchema,
  OperationAuthCheckSchema,
  OperationAuthResponseSchema,
  type TargetConfig,
} from '@studio/contracts';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../http/errors.js';
import type { CollectionStore } from '../modules/collections/store.js';
import type { AuthManager } from '../modules/security/auth-manager.js';
import type { AuthorizationPolicy } from '../modules/security/authorization-policy.js';
import { checkOperationAuth } from '../modules/security/operation-auth.js';

export interface AuthRouterDeps {
  authManager: AuthManager;
  policy: AuthorizationPolicy;
  collections: Pick<CollectionStore, 'get'>;
  registry: readonly TargetConfig[];
}

const OperationsQuerySchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    environmentId: z.string().min(1).max(64),
    credentialRef: z.string().min(1).max(64).optional(),
    authIntent: AuthIntentSchema.optional(),
  })
  .strict();

function invalid(error: z.ZodError, what: string): AppError {
  return new AppError(
    400,
    'VALIDATION_FAILED',
    `Invalid ${what}`,
    error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}

/** Studio routes for the Authentication Manager. Responses carry state only; no secret or token value. */
export function createAuthRouter(deps: AuthRouterDeps): Router {
  const { authManager, policy, collections, registry } = deps;
  const router = Router();

  router.get('/auth/profiles', (_req, res) => {
    res.json(AuthProfilesResponseSchema.parse({ profiles: authManager.profiles() }));
  });

  router.get('/auth/status', (req, res) => {
    const raw = req.query['profileId'];
    if (raw !== undefined && (typeof raw !== 'string' || raw === '')) throw new AppError(400, 'VALIDATION_FAILED', 'Invalid profileId');
    const statuses = authManager.status(raw);
    if (raw !== undefined && statuses.length === 0) throw new AppError(404, 'NOT_FOUND', 'Unknown credential profile');
    res.json(AuthStatusResponseSchema.parse({ statuses }));
  });

  router.post('/auth/authenticate', async (req, res) => {
    const parsed = AuthenticateRequestSchema.safeParse(req.body);
    if (!parsed.success) throw invalid(parsed.error, 'authenticate request');
    // A failed attempt throws its own AppError (502 AUTH_FAILED, 503 AUTH_CONFIG_INVALID, 422 CREDENTIAL_UNAVAILABLE).
    const status = await authManager.authenticate(parsed.data);
    if (status.state === 'not-configured') throw new AppError(422, 'CREDENTIAL_UNAVAILABLE', 'The credential profile is not configured');
    res.json(AuthProfileStatusSchema.parse(status));
  });

  router.post('/auth/disconnect', (req, res) => {
    const parsed = DisconnectRequestSchema.safeParse(req.body);
    if (!parsed.success) throw invalid(parsed.error, 'disconnect request');
    res.json(DisconnectResponseSchema.parse(authManager.disconnect(parsed.data.profileId)));
  });

  router.get('/auth/operations', (req, res) => {
    const parsed = OperationsQuerySchema.safeParse(req.query);
    if (!parsed.success) throw invalid(parsed.error, 'query');
    const { collectionId, environmentId, credentialRef, authIntent } = parsed.data;
    const collection = collections.get(collectionId);
    if (collection === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection not found');
    const environment = registry.find((t) => t.id === environmentId);
    const operations = collection.operations.map((operation) => {
      // The plan is server-internal and never part of the contract.
      const checked = checkOperationAuth(
        {
          collection,
          operation,
          environment,
          ...(credentialRef === undefined ? {} : { credentialRef }),
          ...(authIntent === undefined ? {} : { authIntent }),
        },
        { policy, auth: authManager },
      );
      return OperationAuthCheckSchema.parse(Object.fromEntries(Object.entries(checked).filter(([key]) => key !== 'plan')));
    });
    res.json(OperationAuthResponseSchema.parse({ collectionId, environmentId, credentialRef: credentialRef ?? null, operations }));
  });

  return router;
}
