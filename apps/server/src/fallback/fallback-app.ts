import type { ErrorEnvelope } from '@studio/contracts';
import express, { type Express } from 'express';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { securityHeaders } from '../http/security-headers.js';

// Resolved from this file, never from process.cwd(): the same relative depth holds for src/ and dist/.
const fixturesDir = fileURLToPath(new URL('../../../../fixtures/fallback/', import.meta.url));

interface Station {
  id: string;
  [key: string]: unknown;
}

function loadJson<T>(relative: string): T {
  return JSON.parse(readFileSync(`${fixturesDir}${relative}`, 'utf8')) as T;
}

const DOCS_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>FALLBACK – Synthetic Charge-like API (fictional)</title></head>
<body>
<div id="swagger-ui"></div>
<script>
  const ui = SwaggerUIBundle({
    url: './openapi.json',
    dom_id: '#swagger-ui',
  });
</script>
</body>
</html>
`;

/** Read-only synthetic FALLBACK API. Fictional data; not evidence of any real API behaviour. */
export function createFallbackApp(): Express {
  const stations = loadJson<Station[]>('data/stations.json');
  const sessions = loadJson<unknown[]>('data/sessions.json');
  const spec = loadJson<unknown>('charge-like.openapi.json');

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const body: ErrorEnvelope = { error: { code: 'VALIDATION_FAILED', message: 'Method not allowed: the fallback is read-only' } };
    res.status(405).json(body);
  });
  app.get('/fallback/v1/stations', (_req, res) => res.json(stations));
  app.get('/fallback/v1/stations/:stationId', (req, res) => {
    const station = stations.find((s) => s.id === req.params['stationId']);
    if (station === undefined) {
      const body: ErrorEnvelope = { error: { code: 'NOT_FOUND', message: 'Station not found' } };
      res.status(404).json(body);
      return;
    }
    res.json(station);
  });
  app.get('/fallback/v1/sessions', (_req, res) => res.json(sessions));
  app.get('/fallback/openapi.json', (_req, res) => res.json(spec));
  app.get('/fallback/docs', (_req, res) => res.type('html').send(DOCS_HTML));
  app.use((_req, res) => {
    const body: ErrorEnvelope = { error: { code: 'NOT_FOUND', message: 'Route not found' } };
    res.status(404).json(body);
  });
  return app;
}
