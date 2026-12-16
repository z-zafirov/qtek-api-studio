import type { ApiCollection, TargetConfig } from '@studio/contracts';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../test-utils/start-test-server.js';
import type { AuthConfig, CredentialProfileConfig } from './auth-config.js';
import { createAuthManager, syntheticInvalid } from './auth-manager.js';

const PATH = '/v1/auth/token';
const API = { title: 'Synthetic', version: '1' };
const user = `u-${randomBytes(4).toString('hex')}`;
const pass = randomBytes(12).toString('hex');
const staticToken = randomBytes(12).toString('hex');
const issued = randomBytes(12).toString('hex');
const env: NodeJS.ProcessEnv = { T_USER: user, T_PASS: pass, S_TOKEN: staticToken };

const profiles: CredentialProfileConfig[] = [
  {
    id: 'tok', label: 'Tok', kind: 'token-acquisition', environmentId: 'env', api: API,
    tokenOperation: { method: 'POST', path: PATH }, usernameEnv: 'T_USER', passwordEnv: 'T_PASS',
    request: { contentType: 'application/json', usernameField: 'username', passwordField: 'password' },
    response: { tokenField: 'access_token', tokenTypeField: 'token_type', expiresInField: 'expires_in' },
  },
  { id: 'stat', label: 'Stat', kind: 'static-bearer', environmentId: 'env', tokenEnv: 'S_TOKEN' },
  { id: 'bas', label: 'Bas', kind: 'basic', environmentId: 'env', usernameEnv: 'T_USER', passwordEnv: 'T_PASS' },
  { id: 'miss', label: 'Miss', kind: 'static-bearer', environmentId: 'env', tokenEnv: 'NOT_SET_ENV' },
];

const props = (names: string[]) => ({ schema: { type: 'object', properties: Object.fromEntries(names.map((n) => [n, {}])) } });
const collection: ApiCollection = {
  id: 'c1', title: API.title, version: API.version, openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass: 'synthetic', importedAt: new Date().toISOString() },
  declaredServers: [], tags: [], securitySchemes: [], globalSecurity: [],
  operations: [
    {
      id: 'issue', method: 'POST', path: PATH, tags: [], deprecated: false, security: [], requiresAuth: false,
      securitySource: 'none', authOptional: false, parameters: [],
      requestSchema: { required: true, content: { 'application/json': props(['username', 'password']) } },
      responses: { '200': { statusCode: '200', content: { 'application/json': props(['access_token', 'token_type', 'expires_in']) } } },
    },
  ],
};

let server: TestServer | undefined;
let requests = 0;
let delayMs = 0;
let expiresIn = 600;

async function setup(clock: { t: number } = { t: 1_000_000 }) {
  requests = 0;
  const app = express();
  app.use(express.json());
  app.post(PATH, (_req, res) => {
    requests += 1;
    setTimeout(() => res.json({ access_token: issued, token_type: 'bearer', expires_in: expiresIn }), delayMs);
  });
  server = await startTestServer(app);
  const origin = server.baseUrl;
  const registry: TargetConfig[] = [
    { id: 'env', label: 'Env', status: 'enabled', verification: 'synthetic-fallback', origin, allowedMethods: ['GET'], allowPrivateNetwork: true },
    { id: 'other', label: 'Other', status: 'enabled', verification: 'verified', origin: 'https://other.example.test', allowedMethods: ['GET'] },
  ];
  const config: AuthConfig = { profiles, rules: [], configErrors: { miss: ['NOT_SET_ENV is not set'] } };
  const manager = createAuthManager({
    config, registry, collections: { get: (id) => (id === 'c1' ? collection : undefined) },
    outbound: { timeoutMs: 2000, maxResponseBytes: 100_000 }, env, now: () => clock.t,
  });
  return { manager, origin, clock };
}

afterEach(async () => {
  await server?.close();
  server = undefined;
  delayMs = 0;
  expiresIn = 600;
});

describe('auth manager', () => {
  it('binds token to env+origin+profile+scheme', async () => {
    const { manager, origin } = await setup();
    const st = await manager.authenticate({ profileId: 'tok', collectionId: 'c1' });
    expect(st.state).toBe('authenticated');
    const ok = manager.resolve('tok', { environmentId: 'env', origin, scheme: 'bearer' });
    expect(ok).toEqual({ ok: true, scheme: 'bearer', headerValue: `Bearer ${issued}`, secrets: [issued] });
    for (const binding of [
      { environmentId: 'other', origin, scheme: 'bearer' as const },
      { environmentId: 'env', origin: 'https://other.example.test', scheme: 'bearer' as const },
    ]) {
      expect(manager.resolve('tok', binding)).toMatchObject({ ok: false, reason: 'profile-environment-mismatch' });
    }
    expect(manager.resolve('tok', { environmentId: 'env', origin, scheme: 'basic' })).toMatchObject({ ok: false, reason: 'unsupported-scheme' });
    expect(manager.resolve('nope', { environmentId: 'env', origin, scheme: 'bearer' })).toMatchObject({ ok: false, reason: 'credential-missing' });
    expect(manager.isTokenOperation('env', API, 'POST', PATH)).toBe(true);
    expect(manager.isTokenOperation('env', API, 'POST', '/other')).toBe(false);
    expect(manager.isTokenOperation('other', API, 'POST', PATH)).toBe(false);
    expect(manager.tokenFieldNames()).toEqual(['access_token']);
    expect(manager.secretValues()).toEqual([issued]);
  });

  it('expires with skew and never refreshes', async () => {
    const { manager, origin, clock } = await setup();
    await manager.authenticate({ profileId: 'tok', collectionId: 'c1' });
    const binding = { environmentId: 'env', origin, scheme: 'bearer' as const };
    clock.t += 600_000 - 30_001;
    expect(manager.resolve('tok', binding).ok).toBe(true);
    clock.t += 1;
    expect(manager.resolve('tok', binding)).toMatchObject({ ok: false, reason: 'credential-expired' });
    expect(manager.status('tok')[0]?.state).toBe('expired');
    expect(manager.secretValues()).toEqual([]);
    expect(manager.resolve('tok', binding)).toMatchObject({ ok: false, reason: 'credential-expired' });
    expect(requests).toBe(1);
    await manager.authenticate({ profileId: 'tok', collectionId: 'c1' });
    expect(manager.resolve('tok', binding).ok).toBe(true);
    expect(requests).toBe(2);
  });

  it('disconnect invalidates locally and reports remoteRevocation not-performed', async () => {
    const { manager, origin } = await setup();
    await manager.authenticate({ profileId: 'tok', collectionId: 'c1' });
    const res = manager.disconnect('tok');
    expect(res.remoteRevocation).toBe('not-performed');
    expect(res.status.state).toBe('not-authenticated');
    expect(res.status.tokenAvailable).toBe(false);
    expect(manager.resolve('tok', { environmentId: 'env', origin, scheme: 'bearer' })).toMatchObject({ ok: false, reason: 'not-authenticated' });
    expect(manager.secretValues()).toEqual([]);
  });

  it('concurrent authenticate sends one request', async () => {
    delayMs = 50;
    const { manager } = await setup();
    const [a, b] = await Promise.all([
      manager.authenticate({ profileId: 'tok', collectionId: 'c1' }),
      manager.authenticate({ profileId: 'tok', collectionId: 'c1' }),
    ]);
    expect(requests).toBe(1);
    expect(a).toEqual(b);
  });

  it('static profiles are ready from env; basic encodes user:pass', async () => {
    const { manager, origin } = await setup();
    const st = manager.status();
    expect(st.find((s) => s.profileId === 'stat')?.state).toBe('ready');
    expect(st.find((s) => s.profileId === 'miss')?.state).toBe('not-configured');
    expect(st.find((s) => s.profileId === 'miss')?.configErrors).toEqual(['NOT_SET_ENV is not set']);
    const b = { environmentId: 'env', origin };
    expect(manager.resolve('stat', { ...b, scheme: 'bearer' })).toMatchObject({ ok: true, headerValue: `Bearer ${staticToken}` });
    const basic = manager.resolve('bas', { ...b, scheme: 'basic' });
    const encoded = Buffer.from(`${user}:${pass}`).toString('base64');
    expect(basic).toEqual({ ok: true, scheme: 'basic', headerValue: `Basic ${encoded}`, secrets: [encoded, pass] });
    expect(manager.resolve('miss', { ...b, scheme: 'bearer' })).toMatchObject({ ok: false, reason: 'credential-missing' });
    expect((await manager.authenticate({ profileId: 'stat' })).state).toBe('ready');
    expect(requests).toBe(0);
  });

  it('records a failed acquisition as an error status without secrets', async () => {
    expiresIn = 0;
    const { manager } = await setup();
    await expect(manager.authenticate({ profileId: 'tok', collectionId: 'c1' })).rejects.toMatchObject({ status: 502, code: 'AUTH_FAILED' });
    const st = manager.status('tok')[0];
    expect(st?.state).toBe('error');
    expect(st?.tokenAvailable).toBe(false);
    expect(st?.lastError).toEqual({ code: 'AUTH_FAILED', message: 'Token response did not match the documented contract' });
  });

  it('a failed reauth rejects and keeps a live token; a failed authenticate after expiry rejects too', async () => {
    const { manager, origin, clock } = await setup();
    const binding = { environmentId: 'env', origin, scheme: 'bearer' as const };
    await manager.authenticate({ profileId: 'tok', collectionId: 'c1' });
    expiresIn = 0;
    await expect(manager.authenticate({ profileId: 'tok', collectionId: 'c1' })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect(manager.resolve('tok', binding).ok).toBe(true);
    clock.t += 600_000;
    await expect(manager.authenticate({ profileId: 'tok', collectionId: 'c1' })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect(manager.resolve('tok', binding)).toMatchObject({ ok: false, reason: 'credential-expired' });
  });

  it('disconnect during an in-flight authenticate leaves the profile not-authenticated', async () => {
    delayMs = 100;
    const { manager, origin } = await setup();
    const pending = manager.authenticate({ profileId: 'tok', collectionId: 'c1' });
    const res = manager.disconnect('tok');
    expect(res.status.state).toBe('not-authenticated');
    await pending;
    expect(manager.resolve('tok', { environmentId: 'env', origin, scheme: 'bearer' })).toMatchObject({ ok: false, reason: 'not-authenticated' });
    expect(manager.status('tok')[0]?.state).toBe('not-authenticated');
    expect(manager.secretValues()).toEqual([]);
  });

  it('a concurrent caller with an unknown collection gets 404, not the running result', async () => {
    delayMs = 50;
    const { manager } = await setup();
    const first = manager.authenticate({ profileId: 'tok', collectionId: 'c1' });
    await expect(manager.authenticate({ profileId: 'tok', collectionId: 'zzz' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await first;
  });

  it('refuses unknown profiles, unknown collections and a missing collection', async () => {
    const { manager } = await setup();
    await expect(manager.authenticate({ profileId: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(manager.authenticate({ profileId: 'tok' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(manager.authenticate({ profileId: 'tok', collectionId: 'zzz' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(() => manager.disconnect('nope')).toThrow();
    expect(requests).toBe(0);
  });

  it('status never contains token, username or password', async () => {
    const { manager } = await setup();
    await manager.authenticate({ profileId: 'tok', collectionId: 'c1' });
    manager.resolve('bas', { environmentId: 'env', origin: 'x', scheme: 'basic' });
    const dump = JSON.stringify([manager.status(), manager.profiles(), manager.disconnect('stat')]);
    for (const s of [issued, user, pass, staticToken, Buffer.from(`${user}:${pass}`).toString('base64')]) {
      expect(dump).not.toContain(s);
    }
  });

  it('syntheticInvalid gives non-secret placeholders', () => {
    expect(syntheticInvalid('bearer')).toMatch(/^qtek-synthetic-invalid-[0-9a-f]{16}$/);
    expect(syntheticInvalid('bearer')).toBe(syntheticInvalid('bearer'));
    expect(syntheticInvalid('basic')).toBe(`Basic ${Buffer.from('qtek-synthetic-invalid:invalid').toString('base64')}`);
  });
});
