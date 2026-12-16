import type { ApiCollection, TargetConfig } from '@studio/contracts';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../test-utils/start-test-server.js';
import type { CredentialProfileConfig } from './auth-config.js';
import { acquireToken } from './token-acquisition.js';

type TokenProfile = Extract<CredentialProfileConfig, { kind: 'token-acquisition' }>;

const PATH = '/v1/auth/token';
const profile: TokenProfile = {
  id: 'tok',
  label: 'Token',
  kind: 'token-acquisition',
  environmentId: 'env',
  api: { title: 'Synthetic', version: '1' },
  tokenOperation: { method: 'POST', path: PATH },
  usernameEnv: 'SOME_USER_ENV',
  passwordEnv: 'SOME_PASS_ENV',
  request: { contentType: 'application/json', usernameField: 'username', passwordField: 'password' },
  response: { tokenField: 'access_token', tokenTypeField: 'token_type', expiresInField: 'expires_in' },
};

function collection(over: { reqProps?: string[]; resProps?: string[]; reqType?: string; title?: string; noOp?: boolean } = {}): ApiCollection {
  const props = (names: string[]) => ({ schema: { type: 'object', properties: Object.fromEntries(names.map((n) => [n, { type: 'string' }])) } });
  return {
    id: 'c1',
    title: over.title ?? 'Synthetic',
    version: '1',
    openapiVersion: '3.0.3',
    provenance: { kind: 'file', dataClass: 'synthetic', importedAt: new Date().toISOString() },
    declaredServers: [],
    tags: [],
    securitySchemes: [],
    globalSecurity: [],
    operations: over.noOp === true ? [] : [
      {
        id: 'issueToken', method: 'POST', path: PATH, tags: [], deprecated: false, security: [], requiresAuth: false,
        securitySource: 'none', authOptional: false, parameters: [],
        requestSchema: { required: true, content: { [over.reqType ?? 'application/json']: props(over.reqProps ?? ['username', 'password']) } },
        responses: { '200': { statusCode: '200', content: { 'application/json': props(over.resProps ?? ['access_token', 'token_type', 'expires_in']) } } },
      },
    ],
  };
}

const user = `u-${randomBytes(4).toString('hex')}`;
const pass = randomBytes(12).toString('hex');
let server: TestServer | undefined;
let hits: { path: string; body: unknown; headers: Record<string, unknown> }[] = [];

async function start(handler: express.RequestHandler): Promise<TargetConfig[]> {
  hits = [];
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    hits.push({ path: req.path, body: req.body, headers: req.headers });
    next();
  });
  app.use(handler);
  server = await startTestServer(app);
  return [{ id: 'env', label: 'Env', status: 'enabled', verification: 'synthetic-fallback', origin: server.baseUrl, allowedMethods: ['GET'], allowPrivateNetwork: true }];
}

afterEach(async () => {
  await server?.close();
  server = undefined;
});

const outbound = { timeoutMs: 2000, maxResponseBytes: 100_000 };
async function run(registry: TargetConfig[], col = collection(), p = profile) {
  return acquireToken({ profile: p, collection: col, environment: registry[0] as TargetConfig, username: user, password: pass, registry, outbound, now: () => 1_000_000 });
}
const issuedToken = randomBytes(10).toString('hex');
const goodBody = { access_token: issuedToken, token_type: 'Bearer', expires_in: 600 };

describe('acquireToken', () => {
  it('sends the documented JSON fields to the exact token path', async () => {
    const reg = await start((_q, res) => res.json(goodBody));
    const r = await run(reg);
    expect(r).toEqual({ ok: true, token: issuedToken, acquiredAt: 1_000_000, expiresAt: 1_600_000 });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.path).toBe(PATH);
    expect(hits[0]?.body).toEqual({ username: user, password: pass });
    expect(hits[0]?.headers['content-type']).toContain('application/json');
  });

  it.each([
    ['missing username field', { reqProps: ['password'] }],
    ['missing token field', { resProps: ['expires_in'] }],
    ['missing expiry field', { resProps: ['access_token'] }],
    ['other title', { title: 'Other' }],
    ['no token operation', { noOp: true }],
    ['form-encoded request', { reqType: 'application/x-www-form-urlencoded' }],
  ])('refuses when the spec lacks the configured fields (no request sent): %s', async (_n, over) => {
    const reg = await start((_q, res) => res.json(goodBody));
    const r = await run(reg, collection(over));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('AUTH_CONFIG_INVALID');
      expect(r.error.message).toBe('The token operation in the imported spec does not match the profile');
    }
    expect(hits).toHaveLength(0);
  });

  it('refuses non-JSON or unsupported content type', async () => {
    const reg = await start((_q, res) => res.type('text/plain').send(JSON.stringify(goodBody)));
    const r = await run(reg);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('AUTH_FAILED');
    const form = { ...profile, request: { ...profile.request, contentType: 'application/x-www-form-urlencoded' } } as unknown as TokenProfile;
    const r2 = await run(reg, collection(), form);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error.code).toBe('AUTH_CONFIG_INVALID');
  });

  it.each([
    ['missing token', { expires_in: 60 }],
    ['empty token', { access_token: '', expires_in: 60 }],
    ['oversized token', { access_token: 'a'.repeat(4097), expires_in: 60 }],
    ['non-printable token', { access_token: 'ab\r\nX-Evil: 1', expires_in: 60 }],
    ['space in token', { access_token: 'ab cd', expires_in: 60 }],
    ['non-string token', { access_token: 5, expires_in: 60 }],
    ['non-bearer type', { access_token: 'abc', token_type: 'mac', expires_in: 60 }],
    ['zero expiry', { access_token: 'abc', expires_in: 0 }],
    ['huge expiry', { access_token: 'abc', expires_in: 86_401 }],
    ['fractional expiry', { access_token: 'abc', expires_in: 1.5 }],
    ['string expiry', { access_token: 'abc', expires_in: '60' }],
  ])('rejects missing/oversized/non-printable token and bad expires_in: %s', async (_n, body) => {
    const reg = await start((_q, res) => res.json(body));
    const r = await run(reg);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toBe('Token response did not match the documented contract');
  });

  it('maps upstream 401 to AUTH_FAILED without the body', async () => {
    const reg = await start((_q, res) => res.status(401).json({ detail: `bad ${user} ${pass}` }));
    const r = await run(reg);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('AUTH_FAILED');
      expect(r.error.message).toBe('Token endpoint answered HTTP 401');
      expect(JSON.stringify(r.error)).not.toContain(pass);
      expect(JSON.stringify(r.error)).not.toContain(user);
    }
  });

  it('does not follow a redirect', async () => {
    const reg = await start((q, res) => (q.path === PATH ? res.redirect(302, '/elsewhere') : res.json(goodBody)));
    const r = await run(reg);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toBe('Token endpoint answered HTTP 302');
    expect(hits.map((h) => h.path)).toEqual([PATH]);
  });

  it('other POST paths are not opened by the exception', async () => {
    const reg = await start((_q, res) => res.json(goodBody));
    const other = { ...profile, tokenOperation: { method: 'POST', path: '/v1/other?x=1' } } as TokenProfile;
    const col = collection();
    const op = col.operations[0];
    if (op !== undefined) op.path = '/v1/other?x=1';
    const r = await run(reg, col, other);
    expect(r.ok).toBe(false);
    expect(hits).toHaveLength(0);
  });

  it('maps a transport error to AUTH_FAILED with the outbound code', async () => {
    const reg = await start((_q, res) => res.json(goodBody));
    await server?.close();
    const r = await run(reg);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('AUTH_FAILED');
      expect(r.error.message).toContain('CONNECTION_FAILED');
    }
  });
});
