import {
  GenerateTestsResponseSchema,
  MAX_CASES_PER_OPERATION,
  MAX_GENERATED_STRING_LENGTH,
  type ApiCollection,
  type ApiOperation,
  type ApiRequest,
  type GenerateTestsResponse,
  type ParameterDefinition,
  type TargetConfig,
  type TestCase,
  type TestCategory,
} from '@studio/contracts';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOpenApiImporter } from '../openapi-import/index.js';
import { designTests, type DesignInput } from './index.js';
import { loadSyntheticPairwiseFixture } from './synthetic-fixture.js';

const ALL: TestCategory[] = ['positive', 'negative', 'boundary', 'pairwise'];
const env: TargetConfig = {
  id: 'charge-fallback',
  label: 'Fallback',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowPrivateNetwork: true,
};
const syntheticPairwise = loadSyntheticPairwiseFixture();

const importer = createOpenApiImporter({
  specSources: [],
  outbound: { timeoutMs: 500, maxResponseBytes: 5_000_000, lookup: (_h, _o, cb) => cb(null, []) },
  now: () => new Date('2026-12-16T00:00:00.000Z'),
});
const importFile = async (url: string): Promise<ApiCollection> =>
  (await importer.importSpec({ source: 'file', filename: 'spec.json', content: readFileSync(new URL(url, import.meta.url), 'utf8') })).collection;

let charge: ApiCollection;
let fallback: ApiCollection;
beforeAll(async () => {
  charge = await importFile('../../../../../docs/inputs/api/charge.openapi.json');
  fallback = await importFile('../../../../../fixtures/fallback/charge-like.openapi.json');
});
afterEach(() => vi.restoreAllMocks());

const find = (c: ApiCollection, id: string): ApiOperation => {
  const op = c.operations.find((o) => o.id === id || o.originalOperationId === id);
  if (op === undefined) throw new Error(`no operation ${id}`);
  return op;
};
const design = (collection: ApiCollection, operation: ApiOperation, over: Partial<DesignInput> = {}): GenerateTestsResponse =>
  GenerateTestsResponseSchema.parse(designTests({ collection, operation, categories: ALL, environment: env, syntheticPairwise, ...over }));

const param = (name: string, schema: unknown, extra: Partial<ParameterDefinition> = {}): ParameterDefinition => ({
  name,
  in: 'query',
  required: false,
  deprecated: false,
  serialization: { style: 'form', explode: true, supported: true },
  schema,
  ...extra,
});
const memOp = (extra: Partial<ApiOperation>): ApiOperation => ({
  id: 'mem',
  method: 'GET',
  path: '/mem',
  tags: [],
  deprecated: false,
  security: [],
  requiresAuth: false,
  securitySource: 'none',
  authOptional: false,
  parameters: [],
  responses: { '200': { statusCode: '200', content: {} } },
  ...extra,
});
const memCollection = (operations: ApiOperation[], openapiVersion = '3.1.0'): ApiCollection => ({
  ...charge,
  id: 'mem-collection',
  openapiVersion,
  provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
  operations,
});
const designMem = (op: ApiOperation, over: Partial<DesignInput> = {}, version = '3.1.0') => design(memCollection([op], version), op, over);
const only = (r: GenerateTestsResponse, category: TestCategory): TestCase[] => r.cases.filter((c) => c.category === category);
const codes = (r: GenerateTestsResponse): string[] => r.warnings.map((w) => w.code);
const statusOf = (c: TestCase): number | undefined => {
  const a = c.assertions.find((x) => x.type === 'status');
  return a?.type === 'status' ? a.expected : undefined;
};
const queryOf = (c: TestCase, name: string): string | undefined => c.request.queryParams[name];
const diffInputs = (a: ApiRequest, b: ApiRequest): string[] => {
  const out: string[] = [];
  for (const field of ['pathParams', 'queryParams', 'headers'] as const) {
    for (const key of new Set([...Object.keys(a[field]), ...Object.keys(b[field])])) {
      if (a[field][key] !== b[field][key]) out.push(`${field}.${key}`);
    }
  }
  if (JSON.stringify(a.body) !== JSON.stringify(b.body)) out.push('body');
  return out;
};

describe('determinism and bounds', () => {
  it('is deterministic across calls and category order', () => {
    const op = find(charge, 'list_stations_api_stations_get');
    const a = JSON.stringify(design(charge, op, { categories: ['pairwise', 'boundary', 'negative', 'positive', 'negative'] }));
    const b = JSON.stringify(design(charge, op, { categories: ALL }));
    expect(a).toBe(b);
    expect(JSON.stringify(design(charge, op))).toBe(b);
  });
  it('does not call Date.now or Math.random', () => {
    const now = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now called');
    });
    const random = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random called');
    });
    expect(() => design(charge, find(charge, 'list_stations_api_stations_get'))).not.toThrow();
    expect(now).not.toHaveBeenCalled();
    expect(random).not.toHaveBeenCalled();
  });
  it('gives unique ids of the form tc_ + 16 hex', () => {
    const r = design(charge, find(charge, 'list_stations_api_stations_get'));
    expect(r.cases.every((c) => /^tc_[0-9a-f]{16}$/.test(c.id))).toBe(true);
    expect(new Set(r.cases.map((c) => c.id)).size).toBe(r.cases.length);
  });
  it('caps at MAX_CASES_PER_OPERATION with a case-cap warning', () => {
    const params = Array.from({ length: 8 }, (_, i) => param(`n${i}`, { type: 'integer', minimum: 1, maximum: 10 }));
    const r = designMem(memOp({ parameters: params }));
    expect(r.cases).toHaveLength(MAX_CASES_PER_OPERATION);
    expect(r.truncated).toBe(true);
    expect(r.warnings.find((w) => w.code === 'case-cap')?.message).toMatch(/^generated 50 of \d+ cases/);
    expect(design(charge, find(charge, 'list_stations_api_stations_get')).truncated).toBe(false);
  });
  it('bounds the warning list', () => {
    const params = Array.from({ length: 150 }, (_, i) => param(`p${i}`, { type: 'string', pattern: 'x' }));
    const r = designMem(memOp({ parameters: params }), { categories: ['negative'] });
    expect(r.warnings).toHaveLength(101);
    expect(r.warnings.at(-1)?.code).toBe('warnings-truncated');
  });
});

describe('positive baseline', () => {
  it('follows example, default, enum precedence at the design level', () => {
    const op = memOp({
      parameters: [
        param('a', { type: 'string', default: 'd1' }, { required: true, example: 'x1' }),
        param('b', { type: 'string', enum: ['d1', 'e1'], default: 'd1' }, { required: true }),
        param('c', { type: 'string', enum: ['e1', 'e2'] }, { required: true }),
        param('opt', { type: 'string', default: 'omitted' }),
      ],
    });
    const [positive] = only(designMem(op, { categories: ['positive'] }), 'positive');
    expect(positive?.request.queryParams).toEqual({ a: 'x1', b: 'd1', c: 'e1' });
    expect(positive?.requiresReview).toBe(false);
  });
  it('needs review and sends an empty value when a required value is unresolved', () => {
    const op = find(charge, 'get_station_api_stations__station_id__get');
    const r = design(charge, op, { categories: ['positive'] });
    const [positive] = r.cases;
    expect(positive?.request.pathParams).toEqual({ station_id: '' });
    expect(positive?.requiresReview).toBe(true);
    expect(positive?.rationale).toContain('station_id');
    expect(codes(r)).toContain('missing-value');
  });
  it('flags an example that violates its own constraints', () => {
    const op = memOp({ parameters: [param('n', { type: 'integer', maximum: 5 }, { required: true, example: 50 })] });
    const r = designMem(op, { categories: ['positive'] });
    expect(r.cases[0]?.requiresReview).toBe(true);
    expect(r.warnings.some((w) => w.code === 'missing-value' && w.path === 'query.n')).toBe(true);
  });
});

describe('approved baseline data', () => {
  const unresolved = (): ApiOperation =>
    memOp({
      parameters: [
        param('q', { type: 'string' }, { required: true }),
        param('d', { type: 'string' }, { required: true, example: 'doc' }),
        param('opt', { type: 'string' }),
      ],
    });
  it('baselineData undefined gives identical output', () => {
    const op = find(charge, 'get_station_api_stations__station_id__get');
    expect(design(charge, op, { baselineData: undefined })).toEqual(design(charge, op));
  });
  it('baselineData fills unresolved required query without review reason', () => {
    const r = designMem(unresolved(), { categories: ['positive'], baselineData: { queryParams: { q: 'abc', d: 'doc' } } });
    const [positive] = r.cases;
    expect(positive?.request.queryParams).toEqual({ q: 'abc', d: 'doc' });
    expect(positive?.requiresReview).toBe(false);
    expect(positive?.rationale).toContain('values from approved baseline data');
    expect(positive?.rationale).not.toContain('query.q');
    expect(r.warnings.filter((w) => w.path === 'query.q')).toEqual([]);
  });
  it('fills an unresolved required path parameter', () => {
    const op = find(charge, 'get_station_api_stations__station_id__get');
    const r = design(charge, op, { categories: ['positive'], baselineData: { pathParams: { station_id: '7' } } });
    expect(r.cases[0]?.request.pathParams).toEqual({ station_id: '7' });
    expect(r.cases[0]?.requiresReview).toBe(false);
  });
  it('baselineData for a documented slot is ignored with warning', () => {
    const r = designMem(unresolved(), { categories: ['positive'], baselineData: { queryParams: { q: 'abc', d: 'other', opt: 'x', nope: 'y' } } });
    expect(r.cases[0]?.request.queryParams).toEqual({ q: 'abc', d: 'doc' });
    const ignored = r.warnings.filter((w) => w.code === 'missing-value' && w.message.startsWith('baseline data for '));
    expect(ignored.map((w) => w.path)).toEqual(['query.d', 'query.nope', 'query.opt']);
    expect(ignored.every((w) => /^baseline data for \S+ ignored: /.test(w.message))).toBe(true);
  });
});

describe('negative cases', () => {
  const op = (): ApiOperation => find(charge, 'list_stations_api_stations_get');
  it('differs from the baseline in exactly one input', () => {
    const r = design(charge, op());
    const [baseline] = only(r, 'positive');
    if (baseline === undefined) throw new Error('no baseline');
    for (const c of [...only(r, 'negative'), ...only(r, 'boundary')]) expect(diffInputs(baseline.request, c.request), c.rationale).toHaveLength(1);
  });
  it('asserts the documented 422 for Charge list_stations', () => {
    const negatives = only(design(charge, op()), 'negative');
    expect(negatives.length).toBe(7);
    for (const c of negatives) {
      expect(statusOf(c)).toBe(422);
      expect(c.requiresReview).toBe(false);
      expect(c.rationale).toContain('spec documents 422 for list_stations_api_stations_get');
      expect(c.assertions.some((a) => a.type === 'schema' && a.dialect === 'openapi-3.1')).toBe(true);
    }
  });
  it('does not generate missing-required for path parameters', () => {
    const r = design(charge, find(charge, 'get_station_api_stations__station_id__get'));
    const negatives = only(r, 'negative');
    expect(negatives.map((c) => c.request.pathParams['station_id'])).toEqual(['abc']);
    const mem = designMem(memOp({ path: '/m/{id}', parameters: [param('id', { type: 'string', minLength: 2 }, { in: 'path', required: true, example: 'ab' })] }));
    expect(only(mem, 'negative').map((c) => c.request.pathParams['id'])).toEqual(['a']);
  });
  it('asserts nothing and needs review when no validation status is documented', () => {
    const o = memOp({ parameters: [param('n', { type: 'integer', minimum: 1 })] });
    const r = designMem(o, { categories: ['negative'] });
    expect(r.cases.length).toBeGreaterThan(0);
    for (const c of r.cases) {
      expect(c.assertions).toEqual([]);
      expect(c.requiresReview).toBe(true);
    }
    expect(r.warnings.some((w) => w.code === 'requires-review' && w.caseId === r.cases[0]?.id)).toBe(true);
  });
  it('asserts nothing when both 400 and 422 are documented, and uses a single documented 400', () => {
    const n = param('n', { type: 'integer', minimum: 1 });
    const both = designMem(memOp({ parameters: [n], responses: { '200': { statusCode: '200', content: {} }, '400': { statusCode: '400', content: {} }, '422': { statusCode: '422', content: {} } } }), { categories: ['negative'] });
    expect(both.cases.every((c) => c.assertions.length === 0 && c.requiresReview)).toBe(true);
    const one = designMem(memOp({ parameters: [n], responses: { '200': { statusCode: '200', content: {} }, '400': { statusCode: '400', content: {} } } }), { categories: ['negative'] });
    expect(one.cases.every((c) => statusOf(c) === 400)).toBe(true);
  });
  it('never asserts 400 unless the operation documents it', () => {
    for (const operation of charge.operations) {
      const documents400 = '400' in operation.responses;
      for (const c of design(charge, operation).cases) {
        if (!documents400) expect(statusOf(c), `${operation.id} ${c.rationale}`).not.toBe(400);
      }
    }
  });
  it('does not assert a status from 4XX or default responses alone', () => {
    const o = memOp({
      parameters: [param('n', { type: 'integer', minimum: 1 })],
      responses: { '200': { statusCode: '200', content: {} }, '4XX': { statusCode: '4XX', content: {} }, default: { statusCode: 'default', content: {} } },
    });
    expect(designMem(o, { categories: ['negative'] }).cases.every((c) => c.assertions.length === 0)).toBe(true);
  });
  it('generates enum and type violations and skips none silently', () => {
    const o = memOp({ parameters: [param('kind', { type: 'string', enum: ['a', 'b'] }, { required: true, example: 'a' }), param('flag', { type: 'boolean' })] });
    const r = designMem(o, { categories: ['negative'] });
    expect(r.cases.map((c) => [c.request.queryParams['kind'], c.request.queryParams['flag']])).toEqual([
      [undefined, undefined],
      ['z', undefined],
      ['a', 'abc'],
    ]);
  });
});

describe('boundary cases', () => {
  it('Charge GET /api/stations boundaries match the cached spec', () => {
    const r = design(charge, find(charge, 'list_stations_api_stations_get'));
    const boundaries = only(r, 'boundary');
    const view = (name: string) => boundaries.filter((c) => queryOf(c, name) !== undefined).map((c) => [queryOf(c, name), statusOf(c)]);
    expect(view('page')).toEqual([['0', 422], ['1', 200]]);
    expect(view('page_size')).toEqual([['0', 422], ['1', 200], ['100', 200], ['101', 422]]);
    expect(view('country')).toEqual([['a', 422], ['aa', 200], ['aaa', 422]]);
    expect(boundaries).toHaveLength(9);
    expect(r.cases.length).toBe(17);
    expect(only(r, 'positive')).toHaveLength(1);
  });
  it('asserts only a status for the Charge 200 whose schema is {}', () => {
    const r = design(charge, find(charge, 'list_stations_api_stations_get'));
    const [positive] = only(r, 'positive');
    expect(positive?.assertions).toEqual([{ type: 'status', expected: 200 }]);
    expect(r.warnings.some((w) => w.code === 'no-schema-assertion' && w.path === 'responses.200')).toBe(true);
  });
  it('steps inside exclusive integer bounds only', () => {
    const o = memOp({ parameters: [param('n', { type: 'integer', exclusiveMinimum: 0 }), param('w', { type: 'number', exclusiveMinimum: 0 })] });
    const r = designMem(o, { categories: ['boundary'] });
    expect(r.cases.map((c) => [c.request.queryParams['n'], c.request.queryParams['w']])).toEqual([['0', undefined], ['1', undefined], [undefined, '0']]);
    expect(r.warnings.some((w) => w.code === 'missing-constraint' && w.path === 'query.w' && /inside step/.test(w.message))).toBe(true);
  });
});

describe('documented limits the generator cannot honour', () => {
  const boundaryOf = (r: GenerateTestsResponse, name: string): TestCase[] => only(r, 'boundary').filter((c) => queryOf(c, name) !== undefined);

  it('does not assert success for a valid-looking boundary when an unsupported keyword may forbid it', () => {
    const o = memOp({ parameters: [param('code', { type: 'string', minLength: 2, maxLength: 2, pattern: '^[A-Z]{2}$' })] });
    const r = designMem(o, { categories: ['boundary'] });
    const valid = boundaryOf(r, 'code').filter((c) => queryOf(c, 'code')?.length === 2);
    expect(valid).toHaveLength(1);
    expect(valid[0]?.assertions).toEqual([]);
    expect(valid[0]?.requiresReview).toBe(true);
    expect(valid[0]?.rationale).toContain('pattern');
    const invalid = boundaryOf(r, 'code').filter((c) => queryOf(c, 'code')?.length !== 2);
    expect(invalid.length).toBeGreaterThan(0);
    expect(invalid.every((c) => statusOf(c) === undefined || statusOf(c) === 422)).toBe(true);
  });
  it('keeps the status assertion for valid boundaries when nothing unsupported is present', () => {
    const o = memOp({ parameters: [param('n', { type: 'integer', minimum: 1, maximum: 3 })] });
    const valid = boundaryOf(designMem(o, { categories: ['boundary'] }), 'n').filter((c) => ['1', '3'].includes(queryOf(c, 'n') ?? ''));
    expect(valid.map(statusOf)).toEqual([200, 200]);
  });
  it('derives no string case above MAX_GENERATED_STRING_LENGTH and warns instead of throwing', () => {
    for (const maxLength of [50_000_000, 2_000_000_000]) {
      const r = designMem(memOp({ parameters: [param('big', { type: 'string', maxLength })] }), { categories: ['negative', 'boundary'] });
      expect(r.cases.every((c) => (queryOf(c, 'big') ?? '').length <= MAX_GENERATED_STRING_LENGTH)).toBe(true);
      expect(r.warnings.some((w) => w.code === 'missing-constraint' && w.message.includes('generation limit'))).toBe(true);
      expect(JSON.stringify(r).length).toBeLessThan(200_000);
    }
  });
  it('still generates string cases at the limit', () => {
    const r = designMem(memOp({ parameters: [param('s', { type: 'string', maxLength: MAX_GENERATED_STRING_LENGTH - 1 })] }), { categories: ['negative'] });
    expect(r.cases.map((c) => queryOf(c, 's')?.length)).toEqual([MAX_GENERATED_STRING_LENGTH]);
  });
  it('never turns a path parameter into an empty segment', () => {
    const p = param('id', { type: 'string', minLength: 1, maxLength: 5 }, { in: 'path', required: true, example: 'abc' });
    const r = designMem(memOp({ path: '/mem/{id}', parameters: [p] }), { categories: ['negative', 'boundary'] });
    expect(r.cases.length).toBeGreaterThan(0);
    expect(r.cases.every((c) => c.request.pathParams['id'] !== '')).toBe(true);
    expect(r.warnings.some((w) => w.message.includes('empty path segment'))).toBe(true);
  });
  it('skips numeric points whose step collapses beyond 2^53', () => {
    const r = designMem(memOp({ parameters: [param('big', { type: 'integer', minimum: 1, maximum: 2 ** 63 })] }), { categories: ['negative', 'boundary'] });
    expect(r.cases.map((c) => queryOf(c, 'big'))).toEqual(['abc', '0', '0', '1']);
    expect(r.warnings.some((w) => w.message.includes('exactly representable'))).toBe(true);
  });
});

describe('fallback and warnings', () => {
  it('yields no negative or boundary cases for the fallback fixture', () => {
    const r = design(fallback, find(fallback, 'getStation'));
    expect(only(r, 'negative')).toEqual([]);
    expect(only(r, 'boundary')).toEqual([]);
    expect(only(r, 'positive')).toHaveLength(1);
  });
  it('gives the fallback getStation positive case a 3.0 schema assertion and review for the unresolved id', () => {
    const [positive] = only(design(fallback, find(fallback, 'getStation')), 'positive');
    expect(positive?.request.pathParams).toEqual({ stationId: '' });
    expect(positive?.requiresReview).toBe(true);
    expect(statusOf(positive as TestCase)).toBe(200);
    expect(positive?.assertions.find((a) => a.type === 'schema')).toMatchObject({ dialect: 'openapi-3.0' });
  });
  it('yields only a missing-constraint warning for an unconstrained parameter', () => {
    const r = designMem(memOp({ parameters: [param('free', { type: 'string' })] }), { categories: ['negative', 'boundary'] });
    expect(r.cases).toEqual([]);
    expect(r.warnings).toEqual([{ code: 'missing-constraint', message: 'no documented constraint on query.free: no negative/boundary cases', path: 'query.free' }]);
  });
  it('reports unsupported keywords and derives nothing from them', () => {
    const o = memOp({
      parameters: [
        param('code', { type: 'string', pattern: '^a$', format: 'uuid', const: 'x' }),
        param('n', { type: 'integer', multipleOf: 2 }),
        param('u', { oneOf: [{ type: 'string' }, { type: 'integer' }] }),
      ],
    });
    const r = designMem(o, { categories: ['negative', 'boundary'] });
    const paths = r.warnings.filter((w) => w.code === 'unsupported-keyword').map((w) => w.path);
    expect(paths).toEqual(['query.code:pattern', 'query.code:format', 'query.code:const', 'query.n:multipleOf', 'query.u:oneOf']);
    expect(r.cases.every((c) => c.request.queryParams['code'] === undefined)).toBe(true);
    expect(r.cases.every((c) => c.request.queryParams['n'] === 'abc')).toBe(true);
  });
  it('reports opaque schema markers', () => {
    const o = memOp({ parameters: [param('m', { 'x-studio-circular': true })] });
    const r = designMem(o, { categories: ['negative'] });
    expect(r.cases).toEqual([]);
    expect(r.warnings[0]).toMatchObject({ code: 'unsupported-keyword', path: 'query.m:circular' });
  });
  it('omits schema assertions for marker schemas and keeps the status', () => {
    const o = memOp({ responses: { '200': { statusCode: '200', content: { 'application/json': { schema: { type: 'object', properties: { a: { 'x-studio-truncated': true } } } } } } } });
    const r = designMem(o, { categories: ['positive'] });
    expect(r.cases[0]?.assertions).toEqual([{ type: 'status', expected: 200 }]);
    expect(r.warnings.some((w) => w.code === 'no-schema-assertion' && /truncated/.test(w.message))).toBe(true);
  });
  it('marks every case of a requiresAuth operation and warns once', () => {
    const r = designMem(memOp({ requiresAuth: true, parameters: [param('n', { type: 'integer', minimum: 1 })] }));
    expect(r.cases.length).toBeGreaterThan(1);
    expect(r.cases.every((c) => c.requiresReview && c.request.credentialRef === undefined)).toBe(true);
    expect(codes(r).filter((c) => c === 'requires-auth')).toHaveLength(1);
  });
  it('generates for a disabled environment with a warning', () => {
    const disabled: TargetConfig = { id: 'qacraft-charge', label: 'Charge', status: 'disabled', verification: 'unverified', allowedMethods: ['GET'] };
    const r = design(charge, find(charge, 'list_stations_api_stations_get'), { environment: disabled });
    expect(r.cases.length).toBe(17);
    expect(codes(r)).toContain('environment-not-executable');
    expect(r.cases.every((c) => c.request.environmentId === 'qacraft-charge')).toBe(true);
  });
  it('warns that request bodies are not mutated and carries the example body', () => {
    const o = memOp({
      method: 'POST',
      requestSchema: { required: true, content: { 'application/json': { schema: { type: 'object' }, example: { name: 'n' } } } },
    });
    const r = designMem(o, { categories: ['positive'] });
    expect(r.cases[0]?.request.body).toEqual({ name: 'n' });
    expect(codes(r)).toContain('body-not-mutated');
    const noExample = designMem(memOp({ method: 'POST', requestSchema: { required: true, content: { 'application/json': { schema: { type: 'object' } } } } }), { categories: ['positive'] });
    expect(noExample.cases[0]?.request.body).toBeUndefined();
    expect(noExample.cases[0]?.requiresReview).toBe(true);
  });
  it('skips parameters with unsupported serialization', () => {
    const o = memOp({
      parameters: [
        param('c', { type: 'integer', minimum: 1 }, { serialization: { style: 'form', explode: true, supported: false } }),
        param('sid', { type: 'string' }, { in: 'cookie', required: true }),
      ],
    });
    const r = designMem(o);
    expect(codes(r)).toContain('unsupported-serialization');
    expect(r.cases.map((c) => c.category)).toEqual(['positive']);
    expect(r.cases[0]?.requiresReview).toBe(true);
  });
});

describe('pairwise', () => {
  it('falls back to the labelled synthetic fixture for a Charge operation', () => {
    const r = design(charge, find(charge, 'list_stations_api_stations_get'));
    expect(only(r, 'pairwise')).toEqual([]);
    expect(r.pairwise).toMatchObject({ source: 'synthetic-fixture', required: 12, covered: 12, missing: [] });
    expect(r.pairwise?.label).toContain('FALLBACK');
    expect(r.pairwise?.rows.map((row) => row.join(''))).toEqual(['000', '011', '101', '110']);
    expect(r.warnings.find((w) => w.code === 'synthetic-pairwise')?.message).toContain('not a Charge schema');
    expect(design(charge, find(charge, 'list_stations_api_stations_get'), { categories: ['positive'] }).pairwise).toBeUndefined();
  });
  it('turns documented enum and boolean factors into pairwise cases', () => {
    const o = memOp({
      parameters: [
        param('color', { type: 'string', enum: ['red', 'green', 'blue'] }),
        param('flag', { type: 'boolean' }),
        param('size', { type: 'string', enum: ['s', 'm'] }, { required: true, example: 's' }),
        param('n', { type: 'integer', minimum: 1, maximum: 9 }),
      ],
    });
    const r = designMem(o, { categories: ['pairwise'] });
    expect(r.pairwise).toMatchObject({ source: 'documented', required: 3 * 2 + 3 * 2 + 2 * 2, missing: [] });
    expect(r.pairwise?.factors.map((f) => f.name)).toEqual(['query.color', 'query.flag', 'query.size']);
    expect(r.cases).toHaveLength(r.pairwise?.rows.length ?? -1);
    expect(r.cases.every((c) => c.category === 'pairwise' && c.request.queryParams['n'] === undefined)).toBe(true);
    expect(r.cases[0]?.request.queryParams).toEqual({ color: 'red', flag: 'true', size: 's' });
    expect(codes(r)).not.toContain('synthetic-pairwise');
  });
  it('reports coverage only for the pairwise rows that survive the case cap', () => {
    const params = [
      ...Array.from({ length: 3 }, (_, i) => param(`n${i}`, { type: 'integer', minimum: 1, maximum: 10 })),
      ...Array.from({ length: 5 }, (_, i) => param(`e${i}`, { type: 'string', enum: ['a', 'b', 'c', 'd', 'e'] })),
    ];
    const r = designMem(memOp({ parameters: params }));
    const kept = only(r, 'pairwise');
    expect(r.truncated).toBe(true);
    expect(kept.length).toBeLessThan(r.pairwise?.required ?? 0);
    expect(r.pairwise?.rows).toHaveLength(kept.length);
    expect(r.pairwise?.rows.map((row) => row.join('|'))).toEqual(kept.map((c) => ['e0', 'e1', 'e2', 'e3', 'e4'].map((n) => c.request.queryParams[n]).join('|')));
    expect(r.pairwise?.covered).toBeLessThan(r.pairwise?.required ?? 0);
    expect(r.pairwise?.missing.length).toBe((r.pairwise?.required ?? 0) - (r.pairwise?.covered ?? 0));
  });
  it('caps documented factors at five and warns', () => {
    const params = Array.from({ length: 7 }, (_, i) => param(`f${i}`, { type: 'boolean' }));
    const r = designMem(memOp({ parameters: params }), { categories: ['pairwise'] });
    expect(r.pairwise?.factors).toHaveLength(5);
    expect(codes(r)).toContain('pairwise-factors-capped');
  });
});

describe('request bodies in the real Charge spec', () => {
  it('carries the StationCreate example, asserts 201, and needs review for auth', () => {
    const r = design(charge, find(charge, 'create_station_api_stations_post'), { categories: ['positive'] });
    expect(r.cases[0]?.request.body).toMatchObject({ name: 'Sofia Tech Park' });
    expect(statusOf(r.cases[0] as TestCase)).toBe(201);
    expect(r.cases[0]?.requiresReview).toBe(true);
  });

  it('mutates top-level body properties one factor at a time', () => {
    const r = design(charge, find(charge, 'create_station_api_stations_post'));
    const [baseline] = only(r, 'positive');
    const bodies = [...only(r, 'negative'), ...only(r, 'boundary')].map((c) => c.request.body as Record<string, unknown>);
    expect(bodies.length).toBeGreaterThan(0);
    const base = baseline?.request.body as Record<string, unknown>;
    for (const body of bodies) {
      const keys = new Set([...Object.keys(base), ...Object.keys(body)]);
      expect([...keys].filter((k) => JSON.stringify(base[k]) !== JSON.stringify(body[k]))).toHaveLength(1);
    }
    expect(bodies.some((b) => !('name' in b))).toBe(true);
    expect(bodies.some((b) => typeof b['name'] === 'string' && b['name'].length === 101)).toBe(true);
    expect(bodies.some((b) => b['max_power_kw'] === 0)).toBe(true);
    const zero = [...only(r, 'negative'), ...only(r, 'boundary')].find((c) => (c.request.body as Record<string, unknown>)['max_power_kw'] === 0);
    expect(zero?.rationale).toContain('exclusive minimum');
    expect(statusOf(zero as TestCase)).toBe(422);
    expect(r.warnings.find((w) => w.code === 'body-not-mutated')?.message).toContain('top-level');
  });
});
