import {
  BulkGenerateTestsResponseSchema,
  ErrorEnvelopeSchema,
  GenerateTestsResponseSchema,
  ImportResponseSchema,
  PreflightResponseSchema,
  RunListResponseSchema,
  TestCaseListResponseSchema,
  TestCaseResponseSchema,
  TestRunDetailSchema,
  type StoredTestCase,
  type TestCase,
} from '@studio/contracts';
import { expect, test, type APIRequestContext } from '@playwright/test';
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

// Stored suites (FALLBACK): every run here shares this file, because a second concurrent run is refused with 409.
const authCrud = readFileSync(new URL('../../fixtures/fallback/auth-crud.openapi.json', import.meta.url), 'utf8');
const ENV_ID = 'charge-fallback';

async function importAuthCrud(request: APIRequestContext): Promise<{ collectionId: string; opId: (name: string) => string }> {
  const imported = ImportResponseSchema.parse(
    await (await request.post('/api/openapi/import', { data: { source: 'file', filename: 'auth-crud.json', content: authCrud } })).json(),
  );
  const opId = (name: string): string => {
    const found = imported.collection.operations.find((o) => o.originalOperationId === name)?.id;
    if (found === undefined) throw new Error(`operation ${name} missing`);
    return found;
  };
  return { collectionId: imported.collection.id, opId };
}

async function createApproved(
  request: APIRequestContext,
  collectionId: string,
  operationId: string,
  over: Record<string, unknown> = {},
): Promise<StoredTestCase> {
  const created = await request.post('/api/tests', {
    data: {
      collectionId,
      operationId,
      category: 'positive',
      name: 'manual case',
      request: { environmentId: ENV_ID, pathParams: {}, queryParams: {}, headers: {} },
      authIntent: 'none',
      assertions: [{ type: 'status', expected: 200 }],
      ...over,
    },
  });
  expect(created.status()).toBe(201);
  const stored = TestCaseResponseSchema.parse(await created.json()).testCase;
  const approved = await request.post(`/api/tests/${stored.id}/approve`, { data: { expectedRevision: stored.revision } });
  expect(approved.status()).toBe(200);
  return TestCaseResponseSchema.parse(await approved.json()).testCase;
}

const refOf = (c: { id: string; revision: number }): { id: string; revision: number } => ({ id: c.id, revision: c.revision });

test('stored suite (FALLBACK): bulk generate -> add manual -> approve -> preflight -> run selected -> report breakdowns', async ({ request }) => {
  const { collectionId, opId } = await importAuthCrud(request);
  const publicPing = opId('publicPing');

  const bulk = BulkGenerateTestsResponseSchema.parse(
    await (
      await request.post('/api/tests/generate', {
        data: { collectionId, environmentId: ENV_ID, scope: { kind: 'operations', operationIds: [publicPing] }, categories: ['positive'] },
      })
    ).json(),
  );
  expect(bulk.summary.created).toBeGreaterThan(0);

  const listed = TestCaseListResponseSchema.parse(await (await request.get(`/api/tests?collectionId=${collectionId}`)).json());
  const generated = listed.testCases.filter((c) => c.origin === 'generated');
  expect(generated.length).toBeGreaterThan(0);
  const approvedGenerated: StoredTestCase[] = [];
  for (const c of generated.slice(0, 1)) {
    // The fixture spec types the ping body as a Resource while the server answers {ok:true}, so the generated schema assertion would fail; keep the status check.
    const patched = await request.patch(`/api/tests/${c.id}`, { data: { expectedRevision: c.revision, changes: { assertions: [{ type: 'status', expected: 200 }] } } });
    expect(patched.status()).toBe(200);
    const edited = TestCaseResponseSchema.parse(await patched.json()).testCase;
    const res = await request.post(`/api/tests/${edited.id}/approve`, { data: { expectedRevision: edited.revision } });
    expect(res.status()).toBe(200);
    approvedGenerated.push(TestCaseResponseSchema.parse(await res.json()).testCase);
  }
  const manual = await createApproved(request, collectionId, publicPing, { name: 'manual ping' });
  expect(manual.origin).toBe('manual');

  const refs = [...approvedGenerated, manual].map(refOf);
  const pre = PreflightResponseSchema.parse(
    await (await request.post('/api/tests/preflight', { data: { collectionId, environmentId: ENV_ID, selection: { kind: 'refs', refs } } })).json(),
  );
  expect(pre.eligibleRefs).toEqual(refs);
  expect(pre.batchPlan.required).toBe(false);
  expect(pre.summary).toMatchObject({ selected: refs.length, executable: refs.length });

  const res = await request.post('/api/tests/run', { data: { collectionId, environmentId: ENV_ID, refs, confirmedStateChanges: [] } });
  expect(res.status()).toBe(201);
  const run = TestRunDetailSchema.parse(await res.json());
  expect(run.results.map((r) => r.verdict)).toEqual(refs.map(() => 'passed'));
  expect(run.results.map((r) => r.caseRef)).toEqual(refs);
  expect(run.report.counts).toMatchObject({ passed: refs.length, skipped: 0 });
  expect(run.report.byOrigin?.map((g) => g.key).sort()).toEqual(['manual', 'modified']);
  expect(run.report.byMethod?.[0]).toMatchObject({ key: 'GET', total: refs.length });
  expect(run.report.byCategory?.[0]?.key).toBe('positive');
  expect(run.report.byOperation?.[0]).toMatchObject({ operationId: publicPing, executed: true });
  expect(run.report.design?.scope).toBe('design-only-not-execution');
  expect(run.report.operationCoverage.scope).toBe('collection-imported-operations');

  const history = RunListResponseSchema.parse(await (await request.get('/api/runs')).json());
  expect(history.runs.some((r) => r.id === run.id)).toBe(true);
});

test('preflight all over 20 eligible: batch plan, run batch 1 only, nothing truncated', async ({ request }) => {
  const { collectionId, opId } = await importAuthCrud(request);
  const publicPing = opId('publicPing');
  for (let i = 0; i < 25; i += 1) await createApproved(request, collectionId, publicPing, { name: `bulk ${i}` });

  const pre = PreflightResponseSchema.parse(
    await (
      await request.post('/api/tests/preflight', { data: { collectionId, environmentId: ENV_ID, selection: { kind: 'all', operationIds: [publicPing] } } })
    ).json(),
  );
  // The same spec content maps to one collection id, so cases from earlier tests in this file may also be stored.
  const eligible = pre.eligibleRefs.length;
  expect(eligible).toBeGreaterThanOrEqual(25);
  expect(pre.batchPlan.required).toBe(true);
  expect(pre.batchPlan.batches.map((b) => b.length)).toEqual([20, ...(eligible > 40 ? [20] : []), ...(eligible % 20 === 0 ? [] : [eligible % 20])]);
  expect(pre.batchPlan.batches.flat()).toEqual(pre.eligibleRefs);

  const tooMany = await request.post('/api/tests/run', {
    data: { collectionId, environmentId: ENV_ID, refs: pre.eligibleRefs, confirmedStateChanges: [] },
  });
  expect(tooMany.status()).toBe(400);
  expect(JSON.stringify(ErrorEnvelopeSchema.parse(await tooMany.json()).error.details)).toContain(`${eligible} cases selected; a run takes at most 20`);

  const first = pre.batchPlan.batches[0] ?? [];
  const res = await request.post('/api/tests/run', { data: { collectionId, environmentId: ENV_ID, refs: first, confirmedStateChanges: [] } });
  expect(res.status()).toBe(201);
  const run = TestRunDetailSchema.parse(await res.json());
  expect(run.results).toHaveLength(20);
  expect(run.results.map((r) => r.caseRef)).toEqual(first);
  expect(run.report.counts).toMatchObject({ passed: 20, total: 20 });
});

test('authorized fixture CRUD with confirmation; unconfirmed write blocked', async ({ request }) => {
  const { collectionId, opId } = await importAuthCrud(request);
  const auth = await request.post('/api/auth/authenticate', { data: { profileId: 'fallback-token', collectionId } });
  expect(auth.status()).toBe(200);

  const tokenCase = (operation: string, name: string, extra: { pathParams?: Record<string, string>; body?: unknown }, status: number) =>
    createApproved(request, collectionId, opId(operation), {
      name,
      authIntent: 'configured',
      assertions: [{ type: 'status', expected: status }],
      request: { environmentId: ENV_ID, pathParams: extra.pathParams ?? {}, queryParams: {}, headers: {}, credentialRef: 'fallback-token', ...(extra.body === undefined ? {} : { body: extra.body }) },
    });
  const runRefs = (refs: { id: string; revision: number }[], confirmed: { id: string; revision: number }[]) =>
    request.post('/api/tests/run', { data: { collectionId, environmentId: ENV_ID, refs, confirmedStateChanges: confirmed } });

  const create = await tokenCase('createTestResource', 'create', { body: { name: 'e2e' } }, 201);

  const unconfirmed = TestRunDetailSchema.parse(await (await runRefs([refOf(create)], [])).json());
  expect(unconfirmed.results[0]).toMatchObject({ verdict: 'skipped', skipReason: 'blocked' });
  expect(unconfirmed.results[0]?.blockReasons?.map((b) => b.reason)).toContain('confirmation-required');
  expect(unconfirmed.report.counts.blocked).toBe(1);

  const created = TestRunDetailSchema.parse(await (await runRefs([refOf(create)], [refOf(create)])).json());
  expect(created.results[0]?.verdict).toBe('passed');

  const id = 'qtek-test-1';
  const steps = [
    await tokenCase('getTestResource', 'get', { pathParams: { resourceId: id } }, 200),
    await tokenCase('replaceTestResource', 'put', { pathParams: { resourceId: id }, body: { name: 'put' } }, 200),
    await tokenCase('updateTestResource', 'patch', { pathParams: { resourceId: id }, body: { name: 'patch' } }, 200),
    await tokenCase('deleteTestResource', 'delete', { pathParams: { resourceId: id } }, 204),
  ];
  const crud = TestRunDetailSchema.parse(await (await runRefs(steps.map(refOf), steps.slice(1).map(refOf))).json());
  expect(crud.results.map((r) => r.verdict)).toEqual(['passed', 'passed', 'passed', 'passed']);
  expect(JSON.stringify(crud)).not.toContain(process.env['FALLBACK_AUTH_PASSWORD'] ?? 'no-such-secret');
});
