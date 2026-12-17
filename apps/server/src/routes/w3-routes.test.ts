import {
  ErrorEnvelopeSchema,
  GenerateTestsResponseSchema,
  ImportResponseSchema,
  RunListResponseSchema,
  TestRunDetailSchema,
  type RunCaseInput,
  type TargetConfig,
  type TestCase,
} from '@studio/contracts';
import express from 'express';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createFallbackApp } from '../fallback/fallback-app.js';
import { startTestServer, type TestServer } from '../test-utils/start-test-server.js';

const config = { host: '127.0.0.1', port: 0, chargeDemoEnabled: false } as const;
const fixtureText = readFileSync(new URL('../../../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');

let fallback: TestServer;
let studio: TestServer;
let hits = 0;
let collectionId = '';
const cases: Record<'listStations' | 'listSessions' | 'getStation', TestCase> = {} as never;

const post = (path: string, body: unknown, raw = false): Promise<Response> =>
  fetch(`${studio.baseUrl}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ? (body as string) : JSON.stringify(body) });
const runBody = (list: TestCase[], over: Record<string, unknown> = {}, reviewed = false) => ({
  collectionId,
  environmentId: 'charge-fallback',
  cases: list.map((c): RunCaseInput => ({ ...c, reviewed })),
  ...over,
});
async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = ErrorEnvelopeSchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  return body.error;
}

beforeAll(async () => {
  const counted = express();
  counted.use((_req, _res, next) => {
    hits += 1;
    next();
  });
  counted.use(createFallbackApp());
  fallback = await startTestServer(counted);
  const target: TargetConfig = {
    id: 'charge-fallback',
    label: 'Fallback',
    status: 'enabled',
    verification: 'synthetic-fallback',
    origin: fallback.baseUrl,
    allowedMethods: ['GET'],
    allowPrivateNetwork: true,
  };
  studio = await startTestServer(createApp({ config, registry: [target], specSources: [] }));
  const imported = ImportResponseSchema.parse(await (await post('/openapi/import', { source: 'file', filename: 'x.json', content: fixtureText })).json());
  collectionId = imported.collection.id;
  for (const name of ['listStations', 'listSessions', 'getStation'] as const) {
    const operationId = imported.collection.operations.find((o) => o.originalOperationId === name)?.id ?? '';
    const generated = GenerateTestsResponseSchema.parse(
      await (await post('/tests/generate', { collectionId, operationId, categories: ['positive'], environmentId: 'charge-fallback' })).json(),
    );
    cases[name] = generated.cases[0] as TestCase;
  }
});
afterAll(async () => {
  await Promise.all([fallback.close(), studio.close()]);
});
beforeEach(() => {
  hits = 0;
});

describe('POST /api/tests/run (FALLBACK)', () => {
  it('listStations and listSessions positives pass, unreviewed getStation is skipped, the demo fails with "Expected status 418, got 200"', async () => {
    const res = await post('/tests/run', runBody([cases.listStations, cases.listSessions, cases.getStation], { includeIntentionalFailure: true }));
    expect(res.status).toBe(201);
    const run = TestRunDetailSchema.parse(await res.json());
    expect(run.results.map((r) => [r.verdict, r.intentionalFailure])).toEqual([
      ['passed', false],
      ['passed', false],
      ['skipped', false],
      ['failed', true],
    ]);
    expect(run.results[2]?.skipReason).toBe('not-reviewed');
    expect(run.results[3]?.assertionResults.find((a) => !a.passed)?.message).toBe('Expected status 418, got 200');
    expect(run).toMatchObject({ passed: 2, failed: 1, errors: 0, skipped: 1, status: 'completed', collectionId, environmentId: 'charge-fallback' });
    expect(run.report).toMatchObject({
      passRate: { numerator: 2, denominator: 3 },
      failedTests: 1,
      failedAssertions: 1,
      intentionalFailures: 1,
      timedOut: false,
      operationCoverage: { executed: 2, imported: 3 },
      dataSource: { kind: 'fallback' },
    });
    expect(run.durationMs).toBeGreaterThan(0);
  });
  it('the runner uses the app executor: one upstream hit per executed case', async () => {
    await post('/tests/run', runBody([cases.listStations, cases.listSessions, cases.getStation], { includeIntentionalFailure: true }));
    expect(hits).toBe(3);
  });
  it('a reviewed getStation with an empty stationId → error VALIDATION_FAILED (refusal is visible, not hidden)', async () => {
    const run = TestRunDetailSchema.parse(await (await post('/tests/run', runBody([cases.getStation], {}, true))).json());
    expect(run.results[0]).toMatchObject({ verdict: 'error', errorCode: 'VALIDATION_FAILED', reviewed: true });
    expect(run.errors).toBe(1);
    expect(hits).toBe(0);
  });
  it('GET /api/runs/:id returns the same run; unknown or malformed id → 404 NOT_FOUND', async () => {
    const created = TestRunDetailSchema.parse(await (await post('/tests/run', runBody([cases.listStations]))).json());
    const got = await fetch(`${studio.baseUrl}/api/runs/${created.id}`);
    expect(got.status).toBe(200);
    expect(TestRunDetailSchema.parse(await got.json())).toEqual(created);
    await expectError(await fetch(`${studio.baseUrl}/api/runs/run_ffffffffffffffff`), 404, 'NOT_FOUND');
    await expectError(await fetch(`${studio.baseUrl}/api/runs/not-a-run`), 404, 'NOT_FOUND');
  });
  it('stored evidence is redacted: no response body values, no authorization or set-cookie', async () => {
    const created = TestRunDetailSchema.parse(await (await post('/tests/run', runBody([cases.listStations, cases.listSessions]))).json());
    const text = JSON.stringify(await (await fetch(`${studio.baseUrl}/api/runs/${created.id}`)).json()).toLowerCase();
    for (const value of ['fictional station alpha', 'fallback-station-001', 'authorization', 'set-cookie']) expect(text).not.toContain(value);
    expect(created.results[0]?.evidence).toMatchObject({ statusCode: 200, bodyKind: 'json' });
  });
});

describe('GET /api/runs', () => {
  it('is empty on a fresh Studio, then lists summaries newest first', async () => {
    const fresh = await startTestServer(createApp({ config, registry: [], specSources: [] }));
    expect(await (await fetch(`${fresh.baseUrl}/api/runs`)).json()).toEqual({ runs: [], storage: 'in-memory' });
    await fresh.close();
    const first = TestRunDetailSchema.parse(await (await post('/tests/run', runBody([cases.listStations]))).json());
    const second = TestRunDetailSchema.parse(await (await post('/tests/run', runBody([cases.listSessions]))).json());
    const list = RunListResponseSchema.parse(await (await fetch(`${studio.baseUrl}/api/runs`)).json());
    expect(list.runs.slice(0, 2).map((r) => r.id)).toEqual([second.id, first.id]);
    expect(Object.keys(list.runs[0] ?? {}).sort()).toEqual(
      ['collectionId', 'counts', 'environmentId', 'finishedAt', 'id', 'passRate', 'startedAt', 'status'],
    );
  });
});

describe('POST /api/tests/run refusals', () => {
  it('invalid body → 400 VALIDATION_FAILED with details', async () => {
    const err = await expectError(await post('/tests/run', {}), 400, 'VALIDATION_FAILED');
    expect(err.message).toBe('Invalid test run request');
    expect(err.details?.length).toBeGreaterThan(0);
  });
  it('malformed JSON → 400 INVALID_JSON', async () => {
    await expectError(await post('/tests/run', '{', true), 400, 'INVALID_JSON');
  });
  it('21 cases → 400, never truncated; nothing executed', async () => {
    const many = Array.from({ length: 21 }, (_v, i) => ({ ...cases.listStations, id: `tc_${String(i).padStart(16, '0')}` }));
    await expectError(await post('/tests/run', runBody(many)), 400, 'VALIDATION_FAILED');
    expect(hits).toBe(0);
  });
  it('a tampered case → 400 VALIDATION_FAILED and nothing is executed', async () => {
    const tampered = { ...cases.getStation, requiresReview: false };
    const err = await expectError(await post('/tests/run', runBody([tampered], {}, true)), 400, 'VALIDATION_FAILED');
    expect(err.details?.[0]?.path).toBe('cases.0');
    expect(hits).toBe(0);
  });
  it('an unknown collection → 404 NOT_FOUND', async () => {
    await expectError(await post('/tests/run', { ...runBody([cases.listStations]), collectionId: 'col_missing' }), 404, 'NOT_FOUND');
  });
  it('accepts a body above the global 100 kb limit (own 1 MB parser) and refuses one above 1 MB', async () => {
    const padded = JSON.stringify({ ...runBody([cases.listStations]), padding: 'x'.repeat(150_000) });
    await expectError(await post('/tests/run', padded, true), 400, 'VALIDATION_FAILED');
    await expectError(await post('/tests/run', JSON.stringify({ padding: 'x'.repeat(1_100_000) }), true), 413, 'PAYLOAD_TOO_LARGE');
  });
});
