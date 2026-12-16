import {
  AuthProfileStatusSchema,
  AuthProfilesResponseSchema,
  AuthStatusResponseSchema,
  DisconnectResponseSchema,
  ErrorEnvelopeSchema,
  ImportResponseSchema,
  OperationAuthResponseSchema,
  type TargetConfig,
} from '@studio/contracts';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { createFallbackApp } from '../fallback/fallback-app.js';
import { loadAuthConfig } from '../modules/security/auth-config.js';
import { startTestServer, type TestServer } from '../test-utils/start-test-server.js';

const fixtures = fileURLToPath(new URL('../../../../fixtures/fallback/', import.meta.url));
const username = `u-${randomBytes(4).toString('hex')}`;
const password = randomBytes(12).toString('hex');
const env: NodeJS.ProcessEnv = { FALLBACK_AUTH_USERNAME: username, FALLBACK_AUTH_PASSWORD: password };
const config = { host: '127.0.0.1', port: 0, aiMode: 'disabled', chargeDemoEnabled: false } as const;

let upstream: TestServer;
let studio: TestServer;
let missingEnvStudio: TestServer;
let wrongEnvStudio: TestServer;
let missingCollectionId = '';
let wrongCollectionId = '';
let collectionId = '';
let otherCollectionId = '';
const logged: string[] = [];
const restore: (() => void)[] = [];
const bodies: string[] = [];

const get = async (path: string, base = studio.baseUrl): Promise<Response> => {
  const res = await fetch(`${base}/api${path}`);
  bodies.push(await res.clone().text());
  return res;
};
const post = async (path: string, body: unknown, base = studio.baseUrl): Promise<Response> => {
  const res = await fetch(`${base}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  bodies.push(await res.clone().text());
  return res;
};
async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = ErrorEnvelopeSchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  return body.error;
}

async function importSpec(base: string, content: string): Promise<string> {
  const res = await post('/openapi/import', { source: 'file', filename: 'auth.json', content }, base);
  return ImportResponseSchema.parse(await res.json()).collection.id;
}

beforeAll(async () => {
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const spy = vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(inspect(args, { depth: 8 })));
    restore.push(() => spy.mockRestore());
  }
  upstream = await startTestServer(createFallbackApp({ auth: { username, password } }));
  const registry: TargetConfig[] = [
    {
      id: 'charge-fallback',
      label: 'Fallback',
      status: 'enabled',
      verification: 'synthetic-fallback',
      origin: upstream.baseUrl,
      allowedMethods: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowPrivateNetwork: true,
    },
  ];
  const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'auth-routes-'));
  const configPath = join(dir, 'auth.json');
  writeFileSync(configPath, readFileSync(`${fixtures}auth-config.fallback.json`, 'utf8'));
  const specText = readFileSync(`${fixtures}auth-crud.openapi.json`, 'utf8');

  studio = await startTestServer(createApp({ config, registry, authConfig: loadAuthConfig(configPath, registry, env), env }));
  collectionId = await importSpec(studio.baseUrl, specText);
  otherCollectionId = await importSpec(studio.baseUrl, JSON.stringify({ openapi: '3.0.3', info: { title: 'Other', version: '1' }, paths: {} }));

  const emptyEnv: NodeJS.ProcessEnv = {};
  missingEnvStudio = await startTestServer(createApp({ config, registry, authConfig: loadAuthConfig(configPath, registry, emptyEnv), env: emptyEnv }));
  missingCollectionId = await importSpec(missingEnvStudio.baseUrl, specText);
  const wrongEnv: NodeJS.ProcessEnv = { FALLBACK_AUTH_USERNAME: username, FALLBACK_AUTH_PASSWORD: password.split('').reverse().join('') };
  wrongEnvStudio = await startTestServer(createApp({ config, registry, authConfig: loadAuthConfig(configPath, registry, wrongEnv), env: wrongEnv }));
  wrongCollectionId = await importSpec(wrongEnvStudio.baseUrl, specText);
});

beforeEach(() => {
  bodies.length = 0;
});

afterAll(async () => {
  restore.forEach((r) => r());
  await studio.close();
  await missingEnvStudio.close();
  await wrongEnvStudio.close();
  await upstream.close();
});

describe('auth routes', () => {
  it('profiles list references only', async () => {
    const res = await get('/auth/profiles');
    expect(res.status).toBe(200);
    const { profiles } = AuthProfilesResponseSchema.parse(await res.json());
    expect(profiles.map((p) => p.id).sort()).toEqual(['fallback-basic', 'fallback-token']);
    const text = bodies.join('');
    expect(text).not.toContain(password);
    expect(text).not.toContain('FALLBACK_AUTH_PASSWORD');
    const creds = await (await get('/security/credentials')).json();
    expect(JSON.stringify(creds)).toContain('fallback-token');
    await expectError(await get('/auth/status?profileId=nope'), 404, 'NOT_FOUND');
    const status = AuthStatusResponseSchema.parse(await (await get('/auth/status')).json());
    expect(status.statuses).toHaveLength(2);
  });

  it('authenticate → authenticated with expiresAt; token absent from every route response', async () => {
    const res = await post('/auth/authenticate', { profileId: 'fallback-token', collectionId });
    expect(res.status).toBe(200);
    const status = AuthProfileStatusSchema.parse(await res.json());
    expect(status.state).toBe('authenticated');
    expect(status.tokenAvailable).toBe(true);
    expect(status.expiresAt).toBeDefined();
    const again = AuthProfileStatusSchema.parse(await (await post('/auth/authenticate', { profileId: 'fallback-token', collectionId })).json());
    expect(again.state).toBe('authenticated');
    await get('/auth/status');
    await get('/auth/operations?collectionId=' + collectionId + '&environmentId=charge-fallback&credentialRef=fallback-token');
    await get('/security/credentials');
    const text = bodies.join('');
    expect(text).not.toContain(password);
    expect(text).not.toMatch(/access_token/);
    expect(text).not.toMatch(/[0-9a-f]{64}/);
    await expectError(await post('/auth/authenticate', { profileId: 'nope', collectionId }), 404, 'NOT_FOUND');
    await expectError(await post('/auth/authenticate', { profileId: 'fallback-token', collectionId: 'nope' }), 404, 'NOT_FOUND');
  });

  it('disconnect → not-authenticated, remoteRevocation not-performed', async () => {
    await post('/auth/authenticate', { profileId: 'fallback-token', collectionId });
    const res = await post('/auth/disconnect', { profileId: 'fallback-token' });
    expect(res.status).toBe(200);
    const body = DisconnectResponseSchema.parse(await res.json());
    expect(body.remoteRevocation).toBe('not-performed');
    expect(body.status.state).toBe('not-authenticated');
    expect(body.status.tokenAvailable).toBe(false);
    await expectError(await post('/auth/disconnect', { profileId: 'nope' }), 404, 'NOT_FOUND');
  });

  it('operations endpoint shows requires auth / has profile / authorized / blocked', async () => {
    await post('/auth/disconnect', { profileId: 'fallback-token' });
    const query = `collectionId=${collectionId}&environmentId=charge-fallback`;
    const anon = OperationAuthResponseSchema.parse(await (await get(`/auth/operations?${query}`)).json());
    expect(anon.credentialRef).toBeNull();
    const list = anon.operations.find((o) => o.method === 'GET' && o.path === '/fallback/v1/test-resources');
    expect(list?.requiresAuth).toBe(true);
    expect(list?.hasProfile).toBe(false);
    expect(list?.blocked.map((b) => b.reason)).toContain('credential-missing');

    const before = OperationAuthResponseSchema.parse(await (await get(`/auth/operations?${query}&credentialRef=fallback-token`)).json());
    const unauth = before.operations.find((o) => o.method === 'GET' && o.path === '/fallback/v1/test-resources');
    expect(unauth?.hasProfile).toBe(true);
    expect(unauth?.authenticated).toBe(false);
    expect(unauth?.blocked.map((b) => b.reason)).toContain('not-authenticated');

    await post('/auth/authenticate', { profileId: 'fallback-token', collectionId });
    const after = OperationAuthResponseSchema.parse(await (await get(`/auth/operations?${query}&credentialRef=fallback-token`)).json());
    const read = after.operations.find((o) => o.method === 'GET' && o.path === '/fallback/v1/test-resources');
    expect(read?.authenticated).toBe(true);
    expect(read?.authorized).toBe(true);
    expect(read?.blocked).toEqual([]);
    const del = after.operations.find((o) => o.method === 'DELETE');
    expect(del?.needsConfirmation).toBe(true);
    expect(del?.blocked.map((b) => b.reason)).toContain('confirmation-required');
    expect(del?.blocked.map((b) => b.reason)).toContain('resource-not-test-owned');
    const token = after.operations.find((o) => o.method === 'POST' && o.path === '/fallback/v1/auth/token');
    expect(token?.blocked.map((b) => b.reason)).toContain('token-operation-reserved');

    await expectError(await get(`/auth/operations?collectionId=nope&environmentId=charge-fallback`), 404, 'NOT_FOUND');
    await expectError(await get('/auth/operations?environmentId=charge-fallback'), 400, 'VALIDATION_FAILED');
    // The other collection's spec has no token operation, so the profile cannot be acquired against it.
    await expectError(await post('/auth/authenticate', { profileId: 'fallback-token', collectionId: otherCollectionId }), 503, 'AUTH_CONFIG_INVALID');
  });

  it('maps acquisition failures and missing environment variables', async () => {
    await expectError(await post('/auth/authenticate', { profileId: 'fallback-token', collectionId: missingCollectionId }, missingEnvStudio.baseUrl), 422, 'CREDENTIAL_UNAVAILABLE');
    await expectError(await post('/auth/authenticate', { profileId: 'fallback-token', collectionId: wrongCollectionId }, wrongEnvStudio.baseUrl), 502, 'AUTH_FAILED');
    await expectError(await post('/auth/authenticate', { profileId: 'fallback-token' }), 400, 'VALIDATION_FAILED');
  });

  it('rejects extra body fields (no password accepted from browser)', async () => {
    const extra = await post('/auth/authenticate', { profileId: 'fallback-token', collectionId, password: 'x' });
    await expectError(extra, 400, 'VALIDATION_FAILED');
    await expectError(await post('/auth/disconnect', { profileId: 'fallback-token', token: 'x' }), 400, 'VALIDATION_FAILED');
  });

  it('token value absent from captured console output', async () => {
    await post('/auth/authenticate', { profileId: 'fallback-token', collectionId });
    expect(logged.join('\n')).not.toContain(password);
    expect(logged.join('\n')).not.toMatch(/[0-9a-f]{64}/);
  });
});
