import {
  ApiCollectionSchema,
  CollectionListResponseSchema,
  CredentialListResponseSchema,
  EnvironmentListResponseSchema,
  ErrorEnvelopeSchema,
  ExecutionResultSchema,
  ImportResponseSchema,
  type TargetConfig,
} from '@studio/contracts';
import express from 'express';
import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createFallbackApp } from '../fallback/fallback-app.js';
import { startTestServer, type TestServer } from '../test-utils/start-test-server.js';

const config = { host: '127.0.0.1', port: 0, aiMode: 'disabled', chargeDemoEnabled: false } as const;
const fixtureText = readFileSync(new URL('../../../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');
const fixture = JSON.parse(fixtureText) as Record<string, unknown>;

let upstream: TestServer;
let fallback: TestServer;
let studio: TestServer;
let empty: TestServer;
let hits = 0;

const target = (id: string, origin: string): TargetConfig => ({
  id,
  label: id,
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin,
  allowedMethods: ['GET'],
  allowPrivateNetwork: true,
});

const fastapiHtml = `<html><script>SwaggerUIBundle({ url: '/openapi.json' })</script></html>`;

beforeAll(async () => {
  const mock = express();
  mock.use((_req, _res, next) => {
    hits += 1;
    next();
  });
  mock.get('/docs', (_req, res) => res.type('html').send(fastapiHtml));
  mock.get('/nodocs', (_req, res) => res.type('html').send('<html>dynamic</html>'));
  mock.get('/openapi.json', (_req, res) => res.json(fixture));
  mock.get('/redirect.json', (_req, res) => res.redirect(302, '/openapi.json'));
  upstream = await startTestServer(mock);
  fallback = await startTestServer(createFallbackApp());
  empty = await startTestServer(createApp({ config, registry: [], specSources: [] }));
  studio = await startTestServer(
    createApp({
      config,
      registry: [target('charge-fallback', fallback.baseUrl)],
      specSources: [target('mock-spec', upstream.baseUrl), target('fallback-spec', fallback.baseUrl)],
    }),
  );
});
afterAll(async () => {
  await Promise.all([upstream.close(), fallback.close(), studio.close(), empty.close()]);
});
beforeEach(() => {
  hits = 0;
});

const post = (base: string, path: string, body: unknown, raw = false): Promise<Response> =>
  fetch(`${base}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ? (body as string) : JSON.stringify(body) });
const importBody = (content: string) => ({ source: 'file', filename: 'x.json', content });

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = ErrorEnvelopeSchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  return body.error;
}

describe('import', () => {
  it('imports a JSON file', async () => {
    const res = await post(studio.baseUrl, '/openapi/import', importBody(fixtureText));
    expect(res.status).toBe(201);
    const body = ImportResponseSchema.parse(await res.json());
    expect(body.collection.operations).toHaveLength(3);
    expect(body.collection.provenance.kind).toBe('file');
  });
  it('imports a YAML file', async () => {
    const res = await post(studio.baseUrl, '/openapi/import', { source: 'file', filename: 'x.yaml', content: stringify(fixture) });
    expect(res.status).toBe(201);
    expect(ImportResponseSchema.parse(await res.json()).collection.operations).toHaveLength(3);
  });
  it('imports a spec-url and records provenance', async () => {
    const res = await post(studio.baseUrl, '/openapi/import', { source: 'spec-url', url: `${upstream.baseUrl}/openapi.json` });
    expect(res.status).toBe(201);
    const { collection } = ImportResponseSchema.parse(await res.json());
    expect(collection.provenance).toMatchObject({ kind: 'spec-url', dataClass: 'synthetic' });
  });
  it('discovers the spec from a FastAPI-style swagger-ui page', async () => {
    const res = await post(studio.baseUrl, '/openapi/import', { source: 'swagger-ui-url', url: `${upstream.baseUrl}/docs` });
    expect(res.status).toBe(201);
    const { collection } = ImportResponseSchema.parse(await res.json());
    expect(collection.provenance).toMatchObject({ kind: 'swagger-ui-url', specUrl: `${upstream.baseUrl}/openapi.json` });
  });
  it('gives an actionable 422 when discovery fails', async () => {
    const err = await expectError(await post(studio.baseUrl, '/openapi/import', { source: 'swagger-ui-url', url: `${upstream.baseUrl}/nodocs` }), 422, 'SPEC_DISCOVERY_FAILED');
    expect(err.message).toContain('Provide the direct OpenAPI JSON/YAML URL or upload the file');
  });
  it('refuses redirects and HTML on the spec-url path', async () => {
    const redirect = await expectError(await post(studio.baseUrl, '/openapi/import', { source: 'spec-url', url: `${upstream.baseUrl}/redirect.json` }), 502, 'UPSTREAM_FETCH_FAILED');
    expect(redirect.message).toContain('redirect 302');
    const html = await expectError(await post(studio.baseUrl, '/openapi/import', { source: 'spec-url', url: `${upstream.baseUrl}/docs` }), 400, 'SPEC_INVALID');
    expect(html.message).toContain('Swagger UI URL option');
  });
  it('refuses a non-approved origin without contacting it', async () => {
    const err = await expectError(await post(empty.baseUrl, '/openapi/import', { source: 'spec-url', url: `${upstream.baseUrl}/openapi.json` }), 403, 'DESTINATION_DENIED');
    expect(err.details).toEqual([{ path: 'url', message: 'UNKNOWN_DESTINATION' }]);
    expect(hits).toBe(0);
  });
  it('refuses credentials in the URL', async () => {
    const err = await expectError(await post(studio.baseUrl, '/openapi/import', { source: 'spec-url', url: 'https://user:pw@example.test/openapi.json' }), 403, 'DESTINATION_DENIED');
    expect(err.details?.[0]?.message).toBe('CREDENTIALS_IN_URL');
  });
  it('blocks external refs', async () => {
    const doc = { ...fixture, components: { schemas: { Bad: { $ref: 'https://evil.test/x.json#/A' } } } };
    await expectError(await post(studio.baseUrl, '/openapi/import', importBody(JSON.stringify(doc))), 400, 'EXTERNAL_REF_BLOCKED');
  });
  it('rejects an invalid request body shape', async () => {
    await expectError(await post(studio.baseUrl, '/openapi/import', { source: 'nope' }), 400, 'VALIDATION_FAILED');
  });
  it('accepts a ~500 KB body (route parser runs before the 100 kb global one)', async () => {
    const big = { ...fixture, 'x-pad': 'p'.repeat(500_000) };
    expect((await post(studio.baseUrl, '/openapi/import', importBody(JSON.stringify(big)))).status).toBe(201);
  });
  it('refuses a 1.2 MB file with PAYLOAD_TOO_LARGE', async () => {
    await expectError(await post(studio.baseUrl, '/openapi/import', importBody(' '.repeat(1_200_000))), 413, 'PAYLOAD_TOO_LARGE');
  });
  it('keeps the collection list unchanged after a failed import', async () => {
    const list = async () => CollectionListResponseSchema.parse(await (await fetch(`${studio.baseUrl}/api/collections`)).json()).collections.length;
    const before = await list();
    await post(studio.baseUrl, '/openapi/import', importBody('{"openapi": "3.0.3"'));
    expect(await list()).toBe(before);
  });
  it('refuses a parameter without a valid "in" and stores nothing', async () => {
    const list = async () => CollectionListResponseSchema.parse(await (await fetch(`${studio.baseUrl}/api/collections`)).json()).collections.length;
    const before = await list();
    const doc = {
      openapi: '3.0.3',
      info: { title: 'bad-param', version: '1' },
      paths: { '/x': { get: { parameters: [{ $ref: '#/components/schemas/S' }], responses: { '200': { description: 'ok' } } } } },
      components: { schemas: { S: { type: 'string' } } },
    };
    await expectError(await post(studio.baseUrl, '/openapi/import', importBody(JSON.stringify(doc))), 400, 'SPEC_INVALID');
    expect(await list()).toBe(before);
  });
});

describe('collections, environments, credentials', () => {
  it('lists and fetches collections', async () => {
    const imported = ImportResponseSchema.parse(await (await post(studio.baseUrl, '/openapi/import', importBody(fixtureText))).json());
    const list = CollectionListResponseSchema.parse(await (await fetch(`${studio.baseUrl}/api/collections`)).json());
    expect(list.collections.map((c) => c.id)).toContain(imported.collection.id);
    const one = await fetch(`${studio.baseUrl}/api/collections/${imported.collection.id}`);
    expect(ApiCollectionSchema.parse(await one.json()).id).toBe(imported.collection.id);
    await expectError(await fetch(`${studio.baseUrl}/api/collections/nope`), 404, 'NOT_FOUND');
  });
  it('lists the default environments with the fallback offline and no charge-demo', async () => {
    const s = await startTestServer(createApp({ config }));
    try {
      const { environments } = EnvironmentListResponseSchema.parse(await (await fetch(`${s.baseUrl}/api/environments`)).json());
      expect(environments.find((e) => e.id === 'charge-fallback')).toMatchObject({ mode: 'offline', status: 'enabled' });
      expect(environments.find((e) => e.id === 'qacraft-charge')?.status).toBe('disabled');
      expect(environments.some((e) => e.id === 'charge-demo')).toBe(false);
    } finally {
      await s.close();
    }
  });
  it('lists no credentials and exposes no value field', async () => {
    const body: unknown = await (await fetch(`${studio.baseUrl}/api/security/credentials`)).json();
    expect(CredentialListResponseSchema.parse(body)).toEqual({ credentials: [] });
  });
});

describe('execution', () => {
  it('runs the offline chain: swagger-ui import of the fallback, then getStation', async () => {
    const imported = ImportResponseSchema.parse(
      await (await post(studio.baseUrl, '/openapi/import', { source: 'swagger-ui-url', url: `${fallback.baseUrl}/fallback/docs` })).json(),
    );
    expect(imported.collection.provenance.dataClass).toBe('synthetic');
    const base = { collectionId: imported.collection.id, operationId: 'getStation', environmentId: 'charge-fallback', queryParams: {}, headers: {} };
    const ok = ExecutionResultSchema.parse(await (await post(studio.baseUrl, '/requests/execute', { ...base, pathParams: { stationId: 'fallback-station-001' } })).json());
    expect(ok).toMatchObject({ outcome: 'response', statusCode: 200, body: { kind: 'json', value: { id: 'fallback-station-001' } } });
    const missing = ExecutionResultSchema.parse(await (await post(studio.baseUrl, '/requests/execute', { ...base, pathParams: { stationId: 'nope' } })).json());
    expect(missing).toMatchObject({ outcome: 'response', statusCode: 404 });
  });
  it('ignores declared servers: an environment missing from the registry is refused', async () => {
    const doc = { ...fixture, servers: [{ url: upstream.baseUrl }] };
    const imported = ImportResponseSchema.parse(await (await post(studio.baseUrl, '/openapi/import', importBody(JSON.stringify(doc)))).json());
    hits = 0;
    const res = await post(studio.baseUrl, '/requests/execute', {
      collectionId: imported.collection.id,
      operationId: 'listStations',
      environmentId: 'mock-spec',
      pathParams: {},
      queryParams: {},
      headers: {},
    });
    await expectError(res, 400, 'UNKNOWN_ENVIRONMENT');
    expect(hits).toBe(0);
  });
  it('validates the execute body and reports missing parameters', async () => {
    await expectError(await post(studio.baseUrl, '/requests/execute', { nope: 1 }), 400, 'VALIDATION_FAILED');
    const imported = ImportResponseSchema.parse(await (await post(studio.baseUrl, '/openapi/import', importBody(fixtureText))).json());
    const err = await expectError(
      await post(studio.baseUrl, '/requests/execute', {
        collectionId: imported.collection.id,
        operationId: 'getStation',
        environmentId: 'charge-fallback',
        pathParams: {},
        queryParams: {},
        headers: {},
      }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details?.[0]?.path).toBe('pathParams.stationId');
  });
});
