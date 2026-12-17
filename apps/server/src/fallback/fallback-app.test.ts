import { ErrorEnvelopeSchema } from '@studio/contracts';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../test-utils/start-test-server.js';
import { createOpenApiImporter } from '../modules/openapi-import/index.js';
import { createFallbackApp } from './fallback-app.js';

const username = `user-${randomBytes(4).toString('hex')}`;
const password = randomBytes(12).toString('hex');
let server: TestServer;
let authed: TestServer;
let capped: TestServer;
let shortLived: TestServer;
beforeAll(async () => {
  server = await startTestServer(createFallbackApp());
  authed = await startTestServer(createFallbackApp({ auth: { username, password } }));
  capped = await startTestServer(createFallbackApp({ auth: { username, password }, maxResources: 2 }));
  shortLived = await startTestServer(createFallbackApp({ auth: { username, password, tokenTtlSeconds: 1 } }));
});
afterAll(async () => {
  await Promise.all([server.close(), authed.close(), capped.close(), shortLived.close()]);
});

const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const tokenFor = async (base: string): Promise<string> =>
  ((await (await post(base, '/fallback/v1/auth/token', { username, password })).json()) as { access_token: string }).access_token;
const bearer = (t: string): Record<string, string> => ({ authorization: `Bearer ${t}` });

describe('fallback app', () => {
  it('serves the fixture rows', async () => {
    const stations = (await (await fetch(`${server.baseUrl}/fallback/v1/stations`)).json()) as { id: string }[];
    expect(stations.map((s) => s.id)).toEqual(['fallback-station-001', 'fallback-station-002', 'fallback-station-003']);
    const one = (await (await fetch(`${server.baseUrl}/fallback/v1/stations/fallback-station-001`)).json()) as { id: string };
    expect(one.id).toBe('fallback-station-001');
    const sessions = (await (await fetch(`${server.baseUrl}/fallback/v1/sessions`)).json()) as unknown[];
    expect(sessions).toHaveLength(2);
  });
  it('404s an unknown station with an envelope', async () => {
    const res = await fetch(`${server.baseUrl}/fallback/v1/stations/nope`);
    expect(res.status).toBe(404);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe('NOT_FOUND');
  });
  it('stations stay read-only (405)', async () => {
    const res = await fetch(`${server.baseUrl}/fallback/v1/stations`, { method: 'POST' });
    expect(res.status).toBe(405);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.message).toContain('read-only');
  });
  it('lists issued tokens only when the test option is on', async () => {
    const exposing = await startTestServer(createFallbackApp({ auth: { username, password }, exposeIssuedTokens: true }));
    try {
      const token = await tokenFor(exposing.baseUrl);
      expect(((await (await fetch(`${exposing.baseUrl}/fallback/v1/auth/issued`)).json()) as { tokens: string[] }).tokens).toEqual([token]);
      expect((await fetch(`${authed.baseUrl}/fallback/v1/auth/issued`)).status).toBe(404);
    } finally {
      await exposing.close();
    }
  });

  it('serves the spec and a docs page declaring it', async () => {
    const html = await (await fetch(`${server.baseUrl}/fallback/docs`)).text();
    expect(html).toContain("url: './openapi.json'");
    const spec = (await (await fetch(`${server.baseUrl}/fallback/openapi.json`)).json()) as { openapi: string };
    expect(spec.openapi).toBe('3.0.3');
  });

  it('token endpoint issues and rejects', async () => {
    const ok = await post(authed.baseUrl, '/fallback/v1/auth/token', { username, password });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { access_token: string; token_type: string; expires_in: number };
    expect(body.access_token).toMatch(/^[0-9a-f]{64}$/);
    expect(body.token_type).toBe('Bearer');
    expect(body.expires_in).toBeGreaterThan(0);
    expect((await post(authed.baseUrl, '/fallback/v1/auth/token', { username, password: 'wrong' })).status).toBe(401);
    const bad = await post(authed.baseUrl, '/fallback/v1/auth/token', { username });
    expect(bad.status).toBe(422);
    expect(ErrorEnvelopeSchema.parse(await bad.json()).error.code).toBe('VALIDATION_FAILED');
    const none = await post(server.baseUrl, '/fallback/v1/auth/token', { username, password });
    expect(none.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await none.json()).error.message).toContain('FALLBACK auth not configured');
  });
  it('CRUD requires a valid unexpired bearer', async () => {
    const base = `${authed.baseUrl}/fallback/v1/test-resources`;
    expect((await fetch(base)).status).toBe(401);
    expect((await fetch(base, { headers: bearer('nope') })).status).toBe(401);
    const h = bearer(await tokenFor(authed.baseUrl));
    const created = await post(authed.baseUrl, '/fallback/v1/test-resources', { name: 'a' }, h);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect(id).toMatch(/^qtek-test-\d+$/);
    const one = `${base}/${id}`;
    expect((await fetch(one, { headers: h })).status).toBe(200);
    const put = await fetch(one, { method: 'PUT', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'b' }) });
    expect(((await put.json()) as { name: string }).name).toBe('b');
    const patch = await fetch(one, { method: 'PATCH', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ note: 'n' }) });
    expect(((await patch.json()) as { name: string; note: string })).toMatchObject({ name: 'b', note: 'n' });
    expect((await fetch(`${base}/qtek-test-9999`, { headers: h })).status).toBe(404);
    expect((await fetch(one, { method: 'DELETE', headers: h })).status).toBe(204);
    expect((await fetch(one, { headers: h })).status).toBe(404);
    const list = await fetch(base, { headers: h });
    expect(Array.isArray(await list.json())).toBe(true);
    // no auth configured: nothing can authenticate
    expect((await fetch(`${server.baseUrl}/fallback/v1/test-resources`, { headers: h })).status).toBe(401);
    // expiry
    const short = bearer(await tokenFor(shortLived.baseUrl));
    expect((await fetch(`${shortLived.baseUrl}/fallback/v1/test-resources`, { headers: short })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 1100));
    expect((await fetch(`${shortLived.baseUrl}/fallback/v1/test-resources`, { headers: short })).status).toBe(401);
  });
  it('resource cap', async () => {
    const h = bearer(await tokenFor(capped.baseUrl));
    expect((await post(capped.baseUrl, '/fallback/v1/test-resources', {}, h)).status).toBe(201);
    expect((await post(capped.baseUrl, '/fallback/v1/test-resources', {}, h)).status).toBe(201);
    const over = await post(capped.baseUrl, '/fallback/v1/test-resources', {}, h);
    expect(over.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(await over.json()).error.code).toBe('VALIDATION_FAILED');
  });
  it('serves the auth fixture routes with the right protection', async () => {
    expect((await fetch(`${authed.baseUrl}/fallback/v1/public/ping`)).status).toBe(200);
    expect((await fetch(`${authed.baseUrl}/fallback/v1/optional/ping`)).status).toBe(200);
    expect((await fetch(`${authed.baseUrl}/fallback/v1/staff/summary`)).status).toBe(401);
    const basic = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
    expect((await fetch(`${authed.baseUrl}/fallback/v1/staff/summary`, { headers: { authorization: basic } })).status).toBe(200);
    expect((await fetch(`${authed.baseUrl}/fallback/v1/combo`)).status).toBe(401);
    const spec = (await (await fetch(`${authed.baseUrl}/fallback/auth-crud/openapi.json`)).json()) as { openapi: string };
    expect(spec.openapi).toBe('3.0.3');
  });
  it('spec is labelled FALLBACK and parses via importer', async () => {
    const text = readFileSync(new URL('../../../../fixtures/fallback/auth-crud.openapi.json', import.meta.url), 'utf8');
    const spec = JSON.parse(text) as { info: { title: string }; components: { securitySchemes: Record<string, unknown> } };
    expect(spec.info.title.startsWith('FALLBACK')).toBe(true);
    expect(Object.keys(spec.components.securitySchemes).sort()).toEqual(['apiKeyAuth', 'basicAuth', 'bearerAuth', 'oauthDoc']);
    const importer = createOpenApiImporter({
      specSources: [],
      outbound: { timeoutMs: 500, maxResponseBytes: 1_048_576, lookup: (_h, _o, cb) => cb(null, []) },
      now: () => new Date('2026-12-16T00:00:00.000Z'),
    });
    const { collection } = await importer.importSpec({ source: 'file', filename: 'auth-crud.openapi.json', content: text });
    expect(collection.operations.length).toBe(11);
  });
});
