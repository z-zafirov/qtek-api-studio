import { EnvironmentListResponseSchema, type TargetConfig } from '@studio/contracts';
import { Router } from 'express';
import { toEnvironmentSummary } from '../modules/security/targets.js';

export function createEnvironmentsRouter(deps: { registry: readonly TargetConfig[] }): Router {
  const router = Router();
  router.get('/environments', (_req, res) => {
    res.json(EnvironmentListResponseSchema.parse({ environments: deps.registry.map(toEnvironmentSummary) }));
  });
  return router;
}
