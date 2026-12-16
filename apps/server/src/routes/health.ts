import { HealthResponseSchema, type HealthResponse, type TargetConfig } from '@studio/contracts';
import { Router } from 'express';
import type { ServerConfig } from '../config/env.js';
import { APP_VERSION, SERVICE_NAME } from '../version.js';

export interface HealthDeps {
  config: ServerConfig;
  now: () => Date;
  registry: readonly TargetConfig[];
}

export function createHealthRouter(deps: HealthDeps): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    const anyVerified = deps.registry.some((t) => t.status === 'enabled' && t.verification === 'verified');
    const body: HealthResponse = HealthResponseSchema.parse({
      status: 'ok',
      service: SERVICE_NAME,
      version: APP_VERSION,
      timestamp: deps.now().toISOString(),
      modes: { ai: deps.config.aiMode, dataSource: anyVerified ? 'live' : 'fallback' },
    });
    res.json(body);
  });
  return router;
}
