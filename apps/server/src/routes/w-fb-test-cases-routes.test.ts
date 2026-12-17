import {
  BulkGenerateTestsResponseSchema,
  ErrorEnvelopeSchema,
  GenerateTestsResponseSchema,
  ImportResponseSchema,
  TestCaseListResponseSchema,
  TestCaseResponseSchema,
  type TargetConfig,
} from '@studio/contracts';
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
  allowedMethods: ['GET', 'DELETE'],
  allowPrivateNetwork: true,
};
const deleteSpec = JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Del', version: '1' },
  paths: { '/fallback/v1/things': { delete: { operationId: 'dropThings', responses: { '204': { description: 'gone' } } } } },
});

let studio: TestServer;
let collectionId = '';
let operationId = '';
let deleteCollectionId = '';
let deleteOperationId = '';
let idCounter = 0;

const url = (path: string): string => `${studio.baseUrl}/api${path}`;
const send = (method: string, path: string, body?: unknown, raw = false): Promise<Response> =>
  fetch(url(path), {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: raw ? (body as string) : JSON.stringify(body) }),
  });
const post = (path: string, body: unknown, raw = false) => send('POST', path, body, raw);
const code = async (res: Response): Promise<string> => ErrorEnvelopeSchema.parse(await res.json()).error.code;

const draft = (over: Record<string, unknown> = {}) => ({
  collectionId,
  operationId,
  category: 'positive',
  name: 'Manual case',
  request: { environmentId: 'charge-fallback', pathParams: { stationId: 'st-1' }, queryParams: {}, headers: {} },
  authIntent: 'none',
  assertions: [{ type: 'status', expected: 200 }],
  ...over,
});
const create = async (over: Record<string, unknown> = {}) =>
  TestCaseResponseSchema.parse(await (await post('/tests', draft(over))).json()).testCase;
const list = async (id = collectionId) =>
  TestCaseListResponseSchema.parse(await (await fetch(url(`/tests?collectionId=${id}`))).json());
const bulk = (over: Record<string, unknown> = {}) =>
  post('/tests/generate', { collectionId, environmentId: 'charge-fallback', scope: { kind: 'collection' }, categories: ['positive'], ...over });

beforeAll(async () => {
  studio = await startTestServer(
    createApp({
      config,
      registry: [fallbackEnv],
      specSources: [],
      testCases: { newId: () => `tcr_${(idCounter++).toString(16).padStart(16, '0')}`, limits: { maxPerCollection: 40 } },
    }),
  );
  const imported = ImportResponseSchema.parse(await (await post('/openapi/import', { source: 'file', filename: 'x.json', content: fixtureText })).json());
  collectionId = imported.collection.id;
  operationId = imported.collection.operations.find((o) => o.originalOperationId === 'getStation')?.id ?? '';
  const del = ImportResponseSchema.parse(await (await post('/openapi/import', { source: 'file', filename: 'd.json', content: deleteSpec })).json());
  deleteCollectionId = del.collection.id;
  deleteOperationId = del.collection.operations[0]?.id ?? '';
});
afterAll(async () => {
  await studio.close();
});

describe('test-case routes', () => {
  it('lists with storage in-memory and returns a created case by id and from the list', async () => {
    const empty = await list();
    expect(empty).toMatchObject({ storage: 'in-memory', total: 0, testCases: [] });
    const created = await create();
    const got = TestCaseResponseSchema.parse(await (await fetch(url(`/tests/${created.id}`))).json()).testCase;
    expect(got).toEqual(created);
    const listed = (await list()).testCases.find((c) => c.id === created.id);
    expect(listed).toMatchObject({ id: created.id, revision: created.revision, origin: 'manual', reviewStatus: 'review-required' });
  });

  it('refuses a bad list query and an unknown collection', async () => {
    const bad = await fetch(url('/tests'));
    expect(bad.status).toBe(400);
    expect(await code(bad)).toBe('VALIDATION_FAILED');
    const missing = await fetch(url('/tests?collectionId=nope'));
    expect(missing.status).toBe(404);
  });

  it('GET /tests/:id answers 404 for a missing and a malformed id', async () => {
    for (const id of ['tcr_ffffffffffffffff', 'nope', 'preflight']) {
      const res = await fetch(url(`/tests/${id}`));
      expect(res.status).toBe(404);
      expect(await code(res)).toBe('NOT_FOUND');
    }
  });

  it('POST /tests refuses schema errors, client-sent reviewStatus, a bad operation and an unknown collection', async () => {
    const cases: [Record<string, unknown>, number, string][] = [
      [{ name: '' }, 400, 'VALIDATION_FAILED'],
      [{ reviewStatus: 'approved' }, 400, 'VALIDATION_FAILED'],
      [{ operationId: 'nope' }, 400, 'VALIDATION_FAILED'],
      [{ collectionId: 'nope' }, 404, 'NOT_FOUND'],
    ];
    for (const [over, status, errCode] of cases) {
      const res = await post('/tests', draft(over));
      expect(res.status).toBe(status);
      expect(await code(res)).toBe(errCode);
    }
  });

  it('POST /tests/validate answers 200 also when invalid', async () => {
    const ok = await post('/tests/validate', draft());
    expect(ok.status).toBe(200);
    const bad = await post('/tests/validate', draft({ assertions: [{ type: 'status', expected: 999 }, { type: 'json-exists', path: '' }] }));
    expect(bad.status).toBe(200);
    expect(((await bad.json()) as { validation: { valid: boolean } }).validation.valid).toBe(false);
    expect((await post('/tests/validate', { nope: 1 })).status).toBe(400);
    expect((await post('/tests/validate', draft({ collectionId: 'nope' }))).status).toBe(404);
    const deep = JSON.parse('['.repeat(3000) + ']'.repeat(3000)) as unknown;
    const tooDeep = await post('/tests/validate', draft({ assertions: [{ type: 'schema', schema: { type: 'array', items: deep } }] }));
    expect(tooDeep.status).toBe(200);
    expect(((await tooDeep.json()) as { validation: { valid: boolean } }).validation.valid).toBe(false);
  });

  it('PATCH updates, refuses stale revisions, bad bodies and unknown ids', async () => {
    const created = await create({ name: 'To patch' });
    const ok = await send('PATCH', `/tests/${created.id}`, { expectedRevision: created.revision, changes: { name: 'Renamed' } });
    expect(ok.status).toBe(200);
    expect(TestCaseResponseSchema.parse(await ok.json()).testCase).toMatchObject({ name: 'Renamed', revision: created.revision + 1 });
    const stale = await send('PATCH', `/tests/${created.id}`, { expectedRevision: created.revision, changes: { name: 'Again' } });
    expect(stale.status).toBe(409);
    expect(await code(stale)).toBe('REVISION_CONFLICT');
    expect((await send('PATCH', `/tests/${created.id}`, { expectedRevision: 1, changes: {} })).status).toBe(400);
    expect((await send('PATCH', '/tests/tcr_ffffffffffffffff', { expectedRevision: 1, changes: { name: 'x' } })).status).toBe(404);
  });

  it('approve, reset and duplicate honour the revision and answer 404 for unknown ids', async () => {
    const created = await create({ name: 'Approve me' });
    const approved = await post(`/tests/${created.id}/approve`, { expectedRevision: created.revision });
    expect(approved.status).toBe(200);
    expect(TestCaseResponseSchema.parse(await approved.json()).testCase.reviewStatus).toBe('approved');
    const stale = await post(`/tests/${created.id}/approve`, { expectedRevision: created.revision });
    expect(stale.status).toBe(409);
    expect(await code(stale)).toBe('REVISION_CONFLICT');
    expect((await post(`/tests/${created.id}/approve`, {})).status).toBe(400);
    const current = TestCaseResponseSchema.parse(await (await fetch(url(`/tests/${created.id}`))).json()).testCase;
    const dup = await post(`/tests/${created.id}/duplicate`, { expectedRevision: current.revision });
    expect(dup.status).toBe(201);
    const copy = TestCaseResponseSchema.parse(await dup.json()).testCase;
    expect(copy.id).not.toBe(created.id);
    expect(copy.reviewStatus).toBe('review-required');
    expect((await post(`/tests/${created.id}/duplicate`, { expectedRevision: 99 })).status).toBe(409);
    const reset = await post(`/tests/${created.id}/reset`, { expectedRevision: current.revision });
    expect(reset.status).toBe(400);
    expect(await code(reset)).toBe('VALIDATION_FAILED');
    for (const action of ['approve', 'reset', 'duplicate']) {
      expect((await post(`/tests/tcr_ffffffffffffffff/${action}`, { expectedRevision: 1 })).status).toBe(404);
    }
  });

  it('DELETE removes a case and refuses bad revisions and unknown ids', async () => {
    const created = await create({ name: 'Delete me' });
    expect((await send('DELETE', `/tests/${created.id}`)).status).toBe(400);
    expect((await send('DELETE', `/tests/${created.id}?expectedRevision=abc`)).status).toBe(400);
    const stale = await send('DELETE', `/tests/${created.id}?expectedRevision=${created.revision + 1}`);
    expect(stale.status).toBe(409);
    const ok = await send('DELETE', `/tests/${created.id}?expectedRevision=${created.revision}`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ id: created.id, revision: created.revision, deleted: true });
    expect((await fetch(url(`/tests/${created.id}`))).status).toBe(404);
    expect((await send('DELETE', '/tests/tcr_ffffffffffffffff?expectedRevision=1')).status).toBe(404);
  });

  it('delete of a DELETE-operation case sends no request', async () => {
    const created = await create({
      collectionId: deleteCollectionId,
      operationId: deleteOperationId,
      request: { environmentId: 'charge-fallback', pathParams: {}, queryParams: {}, headers: {} },
      assertions: [{ type: 'status', expected: 204 }],
    });
    // No server listens on the fallback origin; any outbound attempt would fail the request.
    const res = await send('DELETE', `/tests/${created.id}?expectedRevision=${created.revision}`);
    expect(res.status).toBe(200);
  });

  it('route parser accepts 100kb–1MB (400 not 413) and refuses >1MB (413)', async () => {
    const mid = await post('/tests', draft({ notes: 'x'.repeat(200_000) }));
    expect(mid.status).toBe(400);
    expect(await code(mid)).toBe('VALIDATION_FAILED');
    const big = await post('/tests', draft({ notes: 'x'.repeat(1_100_000) }));
    expect(big.status).toBe(413);
  });
});

describe('POST /api/tests/generate (repository)', () => {
  it('legacy generate stores nothing and is unchanged', async () => {
    const before = await list();
    const res = await post('/tests/generate', { collectionId, operationId, categories: ['positive'], environmentId: 'charge-fallback' });
    expect(res.status).toBe(200);
    expect(GenerateTestsResponseSchema.parse(await res.json()).cases.length).toBeGreaterThan(0);
    expect((await list()).total).toBe(before.total);
  });

  it('bulk generate merges, second call creates nothing', async () => {
    const before = (await list()).total;
    const first = BulkGenerateTestsResponseSchema.parse(await (await bulk()).json());
    expect(first.summary.created).toBeGreaterThan(0);
    const afterFirst = await list();
    expect(afterFirst.total).toBe(before + first.summary.created);
    const second = BulkGenerateTestsResponseSchema.parse(await (await bulk()).json());
    expect(second.summary.created).toBe(0);
    expect((await list()).total).toBe(afterFirst.total);
  });

  it('bulk refuses unknown collection, environment and a malformed scope', async () => {
    const missing = await bulk({ collectionId: 'nope' });
    expect(missing.status).toBe(404);
    const env = await bulk({ environmentId: 'nope' });
    expect(env.status).toBe(400);
    expect(await code(env)).toBe('UNKNOWN_ENVIRONMENT');
    const bad = await bulk({ scope: { kind: 'bogus' } });
    expect(bad.status).toBe(400);
    expect(await code(bad)).toBe('VALIDATION_FAILED');
  });

  it('answers 409 TEST_CASE_LIMIT when the per-collection cap is reached', async () => {
    let status = 201;
    for (let i = 0; i < 60 && status === 201; i += 1) status = (await post('/tests', draft({ name: `Fill ${i}` }))).status;
    expect(status).toBe(409);
    const res = await post('/tests', draft({ name: 'Over' }));
    expect(await code(res)).toBe('TEST_CASE_LIMIT');
  });
});
