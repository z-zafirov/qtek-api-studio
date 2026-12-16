import { ErrorEnvelopeSchema, GenerateTestsResponseSchema, ImportResponseSchema } from '@studio/contracts';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const fixture = readFileSync(new URL('../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');

test('generates deterministic test cases for the fallback getStation', async ({ request }) => {
  const imported = ImportResponseSchema.parse(
    await (await request.post('/api/openapi/import', { data: { source: 'file', filename: 'fallback.json', content: fixture } })).json(),
  );
  const data = {
    collectionId: imported.collection.id,
    operationId: 'getStation',
    environmentId: 'charge-fallback',
    categories: ['positive', 'negative', 'boundary', 'pairwise'],
  };
  const first = await request.post('/api/tests/generate', { data });
  expect(first.status()).toBe(200);
  const a = GenerateTestsResponseSchema.parse(await first.json());
  const b = GenerateTestsResponseSchema.parse(await (await request.post('/api/tests/generate', { data })).json());
  expect(b).toEqual(a);
  expect(a.pairwise).toMatchObject({ source: 'synthetic-fixture', covered: 12, required: 12 });
  expect(a.cases.every((c) => /^tc_[0-9a-f]{16}$/.test(c.id))).toBe(true);
});

test('an empty generate request is refused with VALIDATION_FAILED', async ({ request }) => {
  const res = await request.post('/api/tests/generate', { data: {} });
  expect(res.status()).toBe(400);
  expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe('VALIDATION_FAILED');
});
