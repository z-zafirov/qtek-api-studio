import { CredentialListResponseSchema } from '@studio/contracts';
import { Router } from 'express';
import type { CredentialStore } from '../modules/security/credentials.js';

/** IDs and labels only; secret values never leave the server. */
export function createCredentialsRouter(deps: { credentialStore: CredentialStore }): Router {
  const router = Router();
  router.get('/security/credentials', (_req, res) => {
    res.json(CredentialListResponseSchema.parse({ credentials: deps.credentialStore.listRefs() }));
  });
  return router;
}
