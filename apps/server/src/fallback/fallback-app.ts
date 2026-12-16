import type { ErrorEnvelope } from '@studio/contracts';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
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

export interface FallbackOptions {
  auth?: { username: string; password: string; tokenTtlSeconds?: number };
  maxResources?: number;
  /** Test-only: lists the tokens this fixture issued, so a UI test can prove none of them reaches the browser. Never enabled by default. */
  exposeIssuedTokens?: boolean;
}

const DEFAULT_TOKEN_TTL_SECONDS = 3600;
const DEFAULT_MAX_RESOURCES = 100;
const RESOURCES_PATH = '/fallback/v1/test-resources';
const TOKEN_PATH = '/fallback/v1/auth/token';
const ISSUED_PATH = '/fallback/v1/auth/issued';

function envelope(res: Response, status: number, code: ErrorEnvelope['error']['code'], message: string): void {
  const body: ErrorEnvelope = { error: { code, message } };
  res.status(status).json(body);
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Synthetic FALLBACK API: read-only stations plus an opt-in token endpoint and test-owned CRUD. Fictional data; not evidence of any real API behaviour. */
export function createFallbackApp(opts: FallbackOptions = {}): Express {
  const stations = loadJson<Station[]>('data/stations.json');
  const sessions = loadJson<unknown[]>('data/sessions.json');
  const spec = loadJson<unknown>('charge-like.openapi.json');
  const authSpec = loadJson<unknown>('auth-crud.openapi.json');
  const { auth } = opts;
  const maxResources = opts.maxResources ?? DEFAULT_MAX_RESOURCES;
  const tokens = new Map<string, number>();
  const resources = new Map<string, Record<string, unknown>>();
  let nextId = 1;

  const bearerValid = (req: Request): boolean => {
    const header = req.get('authorization');
    if (auth === undefined || header === undefined || !header.startsWith('Bearer ')) return false;
    const expiresAt = tokens.get(header.slice('Bearer '.length));
    if (expiresAt === undefined) return false;
    if (expiresAt <= Date.now()) {
      tokens.delete(header.slice('Bearer '.length));
      return false;
    }
    return true;
  };
  const basicValid = (req: Request): boolean => {
    const header = req.get('authorization');
    if (auth === undefined || header === undefined || !header.startsWith('Basic ')) return false;
    const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');
    return safeEqual(decoded, `${auth.username}:${auth.password}`);
  };
  const unauthorized = (res: Response): void => {
    res.set('www-authenticate', 'Bearer');
    envelope(res, 401, 'AUTH_FAILED', 'Missing, invalid or expired credential');
  };
  const requireBearer = (req: Request, res: Response, next: NextFunction): void => {
    if (bearerValid(req)) next();
    else unauthorized(res);
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    if (req.path === TOKEN_PATH || req.path === RESOURCES_PATH || req.path.startsWith(`${RESOURCES_PATH}/`)) {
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
  app.get('/fallback/auth-crud/openapi.json', (_req, res) => res.json(authSpec));

  const json = express.json({ limit: '16kb' });
  app.post(TOKEN_PATH, json, (req, res) => {
    if (auth === undefined) {
      envelope(res, 503, 'AUTH_CONFIG_INVALID', 'FALLBACK auth not configured');
      return;
    }
    const body: unknown = req.body;
    if (!isRecord(body) || typeof body['username'] !== 'string' || typeof body['password'] !== 'string') {
      envelope(res, 422, 'VALIDATION_FAILED', 'Body must be JSON with string username and password');
      return;
    }
    if (!safeEqual(body['username'], auth.username) || !safeEqual(body['password'], auth.password)) {
      envelope(res, 401, 'AUTH_FAILED', 'Wrong credential');
      return;
    }
    const ttl = auth.tokenTtlSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
    const token = randomBytes(32).toString('hex');
    tokens.set(token, Date.now() + ttl * 1000);
    res.json({ access_token: token, token_type: 'Bearer', expires_in: ttl });
  });
  if (opts.exposeIssuedTokens === true) app.get(ISSUED_PATH, (_req, res) => res.json({ tokens: [...tokens.keys()] }));

  const notFound = (res: Response): void => envelope(res, 404, 'NOT_FOUND', 'Test resource not found');
  const bodyObject = (req: Request, res: Response): Record<string, unknown> | undefined => {
    const body: unknown = req.body ?? {};
    if (isRecord(body)) return body;
    envelope(res, 422, 'VALIDATION_FAILED', 'Body must be a JSON object');
    return undefined;
  };
  app.get(RESOURCES_PATH, requireBearer, (_req, res) => res.json([...resources.values()]));
  app.post(RESOURCES_PATH, requireBearer, json, (req, res) => {
    const body = bodyObject(req, res);
    if (body === undefined) return;
    if (resources.size >= maxResources) {
      envelope(res, 409, 'VALIDATION_FAILED', 'FALLBACK test resource cap reached');
      return;
    }
    const id = `qtek-test-${nextId}`;
    nextId += 1;
    const created = { ...body, id };
    resources.set(id, created);
    res.status(201).json(created);
  });
  app.get(`${RESOURCES_PATH}/:resourceId`, requireBearer, (req, res) => {
    const found = resources.get(String(req.params['resourceId']));
    if (found === undefined) notFound(res);
    else res.json(found);
  });
  const write = (merge: boolean) => (req: Request, res: Response): void => {
    const id = String(req.params['resourceId']);
    const existing = resources.get(id);
    if (existing === undefined) {
      notFound(res);
      return;
    }
    const body = bodyObject(req, res);
    if (body === undefined) return;
    const updated = { ...(merge ? existing : {}), ...body, id };
    resources.set(id, updated);
    res.json(updated);
  };
  app.put(`${RESOURCES_PATH}/:resourceId`, requireBearer, json, write(false));
  app.patch(`${RESOURCES_PATH}/:resourceId`, requireBearer, json, write(true));
  app.delete(`${RESOURCES_PATH}/:resourceId`, requireBearer, (req, res) => {
    if (resources.delete(String(req.params['resourceId']))) res.status(204).end();
    else notFound(res);
  });

  app.get('/fallback/v1/staff/summary', (req, res) => {
    if (!basicValid(req)) {
      res.set('www-authenticate', 'Basic');
      envelope(res, 401, 'AUTH_FAILED', 'Missing or invalid basic credential');
      return;
    }
    res.json({ stations: stations.length, sessions: sessions.length });
  });
  app.get('/fallback/v1/public/ping', (_req, res) => res.json({ ok: true }));
  app.get('/fallback/v1/optional/ping', (req, res) => res.json({ ok: true, authenticated: bearerValid(req) }));
  app.get('/fallback/v1/combo', (req, res) => {
    if (!bearerValid(req) || req.get('x-fallback-key') === undefined) {
      unauthorized(res);
      return;
    }
    res.json({ ok: true });
  });
  app.get('/fallback/docs', (_req, res) => res.type('html').send(DOCS_HTML));
  app.use((_req, res) => {
    const body: ErrorEnvelope = { error: { code: 'NOT_FOUND', message: 'Route not found' } };
    res.status(404).json(body);
  });
  // Express identifies an error handler by its four-argument arity.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    envelope(res, 422, 'VALIDATION_FAILED', 'Request body could not be parsed as JSON');
  });
  return app;
}
