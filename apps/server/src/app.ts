import type { TargetConfig } from '@studio/contracts';
import express, { type Express, type Router } from 'express';
import type { ServerConfig } from './config/env.js';
import { errorMiddleware, notFound } from './http/errors.js';
import { securityHeaders } from './http/security-headers.js';
import { TARGET_REGISTRY } from './modules/security/targets.js';
import { createHealthRouter } from './routes/health.js';

export interface AppDeps {
  config: ServerConfig;
  now?: () => Date;
  registry?: readonly TargetConfig[];
  /** Test-only: never passed by the entry point. */
  extraRouters?: Router[];
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));
  app.use(
    '/api',
    createHealthRouter({
      config: deps.config,
      now: deps.now ?? (() => new Date()),
      registry: deps.registry ?? TARGET_REGISTRY,
    }),
  );
  for (const router of deps.extraRouters ?? []) app.use('/api', router);
  app.use('/api', notFound);
  app.use(errorMiddleware);
  return app;
}
