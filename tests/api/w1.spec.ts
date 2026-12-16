import {
  CollectionListResponseSchema,
  CredentialListResponseSchema,
  EnvironmentListResponseSchema,
  ErrorEnvelopeSchema,
  ImportResponseSchema,
} from '@studio/contracts';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const fixture = readFileSync(new URL('../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');

test('GET /api/environments lists the fallback as offline', async ({ request }) => {
  const res = await request.get('/api/environments');
  const { environments } = EnvironmentListResponseSchema.parse(await res.json());
  expect(environments.find((e) => e.id === 'charge-fallback')).toMatchObject({ mode: 'offline', status: 'enabled' });
  expect(environments.some((e) => e.id === 'charge-demo')).toBe(false);
});

test('imports the fallback fixture and lists the collection', async ({ request }) => {
  const res = await request.post('/api/openapi/import', { data: { source: 'file', filename: 'fallback.json', content: fixture } });
  expect(res.status()).toBe(201);
  const { collection } = ImportResponseSchema.parse(await res.json());
  expect(collection.operations).toHaveLength(3);
  const list = CollectionListResponseSchema.parse(await (await request.get('/api/collections')).json());
  expect(list.collections.map((c) => c.id)).toContain(collection.id);
});

test('execute with an unknown environment returns UNKNOWN_ENVIRONMENT', async ({ request }) => {
  const imported = ImportResponseSchema.parse(
    await (await request.post('/api/openapi/import', { data: { source: 'file', filename: 'fallback.json', content: fixture } })).json(),
  );
  const res = await request.post('/api/requests/execute', {
    data: { collectionId: imported.collection.id, operationId: 'listStations', environmentId: 'nope', pathParams: {}, queryParams: {}, headers: {} },
  });
  expect(res.status()).toBe(400);
  expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe('UNKNOWN_ENVIRONMENT');
});

test('a spec URL on a non-approved origin is denied', async ({ request }) => {
  const res = await request.post('/api/openapi/import', { data: { source: 'spec-url', url: 'https://example.com/openapi.json' } });
  expect(res.status()).toBe(403);
  expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe('DESTINATION_DENIED');
});

test('GET /api/security/credentials lists only the configured profile ids and labels', async ({ request }) => {
  const body = CredentialListResponseSchema.parse(await (await request.get('/api/security/credentials')).json());
  expect(body.credentials.map((c) => c.id)).toEqual(['fallback-token', 'fallback-basic']);
  for (const c of body.credentials) expect(Object.keys(c).sort()).toEqual(['id', 'label']);
});
