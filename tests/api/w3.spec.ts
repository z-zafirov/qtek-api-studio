import { ErrorEnvelopeSchema, GenerateTestsResponseSchema, ImportResponseSchema, TestRunDetailSchema, type TestCase } from '@studio/contracts';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// FALLBACK only: the studio executes against the synthetic fixture server on 127.0.0.1:4010 (second webServer).
const fixture = readFileSync(new URL('../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');

test('Golden Path (FALLBACK): import → generate positives → run selected with the demo → GET run', async ({ request }) => {
  const imported = ImportResponseSchema.parse(
    await (await request.post('/api/openapi/import', { data: { source: 'file', filename: 'fallback.json', content: fixture } })).json(),
  );
  const collectionId = imported.collection.id;
  const positive = async (name: string): Promise<TestCase> => {
    const operationId = imported.collection.operations.find((o) => o.originalOperationId === name)?.id;
    const res = await request.post('/api/tests/generate', { data: { collectionId, operationId, environmentId: 'charge-fallback', categories: ['positive'] } });
    return GenerateTestsResponseSchema.parse(await res.json()).cases[0] as TestCase;
  };
  const cases = [await positive('listStations'), await positive('listSessions'), await positive('getStation')];

  const res = await request.post('/api/tests/run', {
    data: { collectionId, environmentId: 'charge-fallback', cases: cases.map((c) => ({ ...c, reviewed: false })), includeIntentionalFailure: true },
  });
  expect(res.status()).toBe(201);
  const run = TestRunDetailSchema.parse(await res.json());

  expect(run.results.map((r) => r.verdict)).toEqual(['passed', 'passed', 'skipped', 'failed']);
  expect(run.results.at(-1)?.intentionalFailure).toBe(true);
  expect(run).toMatchObject({ passed: 2, failed: 1, errors: 0, skipped: 1, status: 'completed' });
  expect(run.report.passRate).toMatchObject({ numerator: 2, denominator: 3 });
  expect(run.report.failedAssertions).toBe(1);
  expect(run.report.operationCoverage).toMatchObject({ executed: 2, imported: 3, scope: 'collection-imported-operations' });
  expect(run.report.operationCoverage.scopeLabel).toContain('operations imported');
  expect(run.report.dataSource.kind).toBe('fallback');
  expect(run.durationMs).toBeGreaterThan(0);

  const again = await request.get(`/api/runs/${run.id}`);
  expect(again.status()).toBe(200);
  expect(TestRunDetailSchema.parse(await again.json())).toEqual(run);
});

test('refusals: invalid body 400 VALIDATION_FAILED, tampered case 400, unknown run 404', async ({ request }) => {
  const invalid = await request.post('/api/tests/run', { data: {} });
  expect(invalid.status()).toBe(400);
  expect(ErrorEnvelopeSchema.parse(await invalid.json()).error.code).toBe('VALIDATION_FAILED');

  const imported = ImportResponseSchema.parse(
    await (await request.post('/api/openapi/import', { data: { source: 'file', filename: 'fallback.json', content: fixture } })).json(),
  );
  const operationId = imported.collection.operations.find((o) => o.originalOperationId === 'getStation')?.id;
  const generated = GenerateTestsResponseSchema.parse(
    await (await request.post('/api/tests/generate', { data: { collectionId: imported.collection.id, operationId, environmentId: 'charge-fallback', categories: ['positive'] } })).json(),
  );
  const tampered = { ...(generated.cases[0] as TestCase), requiresReview: false, reviewed: true };
  const refused = await request.post('/api/tests/run', {
    data: { collectionId: imported.collection.id, environmentId: 'charge-fallback', cases: [tampered], includeIntentionalFailure: false },
  });
  expect(refused.status()).toBe(400);
  expect(ErrorEnvelopeSchema.parse(await refused.json()).error.code).toBe('VALIDATION_FAILED');

  const missing = await request.get('/api/runs/run_ffffffffffffffff');
  expect(missing.status()).toBe(404);
  expect(ErrorEnvelopeSchema.parse(await missing.json()).error.code).toBe('NOT_FOUND');
});
