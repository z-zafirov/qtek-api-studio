import { CollectionListResponseSchema, ErrorEnvelopeSchema, GenerateTestsResponseSchema, ImportResponseSchema, type TargetConfig } from '@studio/contracts';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { startTestServer, type TestServer } from '../test-utils/start-test-server.js';

const config = { host: '127.0.0.1', port: 0, aiMode: 'disabled', chargeDemoEnabled: false } as const;
const fixtureText = readFileSync(new URL('../../../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');
const fallbackEnv: TargetConfig = {
  id: 'charge-fallback',
  label: 'Fallback',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET'],
  allowPrivateNetwork: true,
};

let studio: TestServer;
let collectionId = '';
let operationId = '';

const post = (path: string, body: unknown, raw = false): Promise<Response> =>
  fetch(`${studio.baseUrl}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ? (body as string) : JSON.stringify(body) });
const generate = (over: Record<string, unknown> = {}) =>
  post('/tests/generate', { collectionId, operationId, categories: ['positive', 'negative', 'boundary', 'pairwise'], environmentId: 'charge-fallback', ...over });

beforeAll(async () => {
  studio = await startTestServer(createApp({ config, registry: [fallbackEnv], specSources: [] }));
  const imported = ImportResponseSchema.parse(await (await post('/openapi/import', { source: 'file', filename: 'x.json', content: fixtureText })).json());
  collectionId = imported.collection.id;
  operationId = imported.collection.operations.find((o) => o.originalOperationId === 'getStation')?.id ?? '';
});
afterAll(async () => {
  await studio.close();
});

describe('POST /api/tests/generate', () => {
  it('generates cases for the fallback getStation', async () => {
    const res = await generate();
    expect(res.status).toBe(200);
    const body = GenerateTestsResponseSchema.parse(await res.json());
    expect(body).toMatchObject({ collectionId, operationId, environmentId: 'charge-fallback', dataClass: 'local-file', truncated: false });
    expect(body.cases).toHaveLength(1);
    expect(body.cases[0]).toMatchObject({ category: 'positive', requiresReview: true });
    expect(body.pairwise).toMatchObject({ source: 'synthetic-fixture', covered: 12, required: 12 });
    expect(body.warnings.map((w) => w.code)).toContain('synthetic-pairwise');
  });
  it('returns identical output for identical requests', async () => {
    const a = await (await generate()).json();
    const b = await (await generate()).json();
    expect(a).toEqual(b);
  });
  it('omits the pairwise report unless requested', async () => {
    expect(GenerateTestsResponseSchema.parse(await (await generate({ categories: ['positive'] })).json()).pairwise).toBeUndefined();
  });

  const refusals: [string, () => Promise<Response>, number, string][] = [
    ['empty body object', () => post('/tests/generate', {}), 400, 'VALIDATION_FAILED'],
    ['empty categories', () => generate({ categories: [] }), 400, 'VALIDATION_FAILED'],
    ['unknown category', () => generate({ categories: ['fuzz'] }), 400, 'VALIDATION_FAILED'],
    ['extra key', () => generate({ credentialRef: 'x' }), 400, 'VALIDATION_FAILED'],
    ['malformed JSON', () => post('/tests/generate', '{not json', true), 400, 'INVALID_JSON'],
    ['unknown collection', () => generate({ collectionId: 'nope' }), 404, 'NOT_FOUND'],
    ['unknown operation', () => generate({ operationId: 'nope' }), 404, 'NOT_FOUND'],
    ['unknown environment', () => generate({ environmentId: 'nope' }), 400, 'UNKNOWN_ENVIRONMENT'],
  ];
  it.each(refusals)('refuses %s with an ErrorEnvelope', async (_name, call, status, code) => {
    const res = await call();
    expect(res.status).toBe(status);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe(code);
  });
  it('leaves the collection store untouched after refusals', async () => {
    await generate({ environmentId: 'nope' });
    const list = CollectionListResponseSchema.parse(await (await fetch(`${studio.baseUrl}/api/collections`)).json());
    expect(list.collections.map((c) => c.id)).toEqual([collectionId]);
  });
});
