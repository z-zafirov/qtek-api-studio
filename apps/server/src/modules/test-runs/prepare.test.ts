import {
  INTENTIONAL_FAILURE_STATUS,
  RunTestsRequestSchema,
  type ApiCollection,
  type RunCaseInput,
  type TargetConfig,
  type TestCase,
  type TestCategory,
} from '@studio/contracts';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import { createOpenApiImporter } from '../openapi-import/index.js';
import { designTests } from '../test-design/index.js';
import { loadSyntheticPairwiseFixture } from '../test-design/synthetic-fixture.js';
import { prepareRun } from './prepare.js';

const env = (over: Partial<TargetConfig> = {}): TargetConfig => ({
  id: 'charge-fallback',
  label: 'Fallback',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET'],
  allowPrivateNetwork: true,
  ...over,
});
const registry: TargetConfig[] = [
  env(),
  env({ id: 'off', status: 'disabled' }),
  env({ id: 'live', label: 'Live', verification: 'verified', origin: 'https://charge-api.qacraft.org', allowPrivateNetwork: false }),
];
const syntheticPairwise = loadSyntheticPairwiseFixture();
const importer = createOpenApiImporter({
  specSources: [],
  outbound: { timeoutMs: 500, maxResponseBytes: 5_000_000, lookup: (_h, _o, cb) => cb(null, []) },
  now: () => new Date('2026-12-16T00:00:00.000Z'),
});
const importFile = async (url: string): Promise<ApiCollection> =>
  (await importer.importSpec({ source: 'file', filename: 'spec.json', content: readFileSync(new URL(url, import.meta.url), 'utf8') })).collection;

let fallback: ApiCollection;
let charge: ApiCollection;
beforeAll(async () => {
  fallback = await importFile('../../../../../fixtures/fallback/charge-like.openapi.json');
  charge = await importFile('../../../../../docs/inputs/api/charge.openapi.json');
});

const operationOf = (c: ApiCollection, id: string) => {
  const op = c.operations.find((o) => o.id === id || o.originalOperationId === id);
  if (op === undefined) throw new Error(`no operation ${id}`);
  return op;
};
function generated(c: ApiCollection, opId: string, categories: TestCategory[], environmentId = 'charge-fallback'): TestCase[] {
  const environment = registry.find((t) => t.id === environmentId) as TargetConfig;
  return designTests({ collection: c, operation: operationOf(c, opId), categories, environment, syntheticPairwise }).cases;
}
const input = (cases: TestCase[], over: { reviewed?: boolean; demo?: boolean; environmentId?: string; collection?: ApiCollection | undefined } = {}) => {
  const collection = 'collection' in over ? over.collection : fallback;
  return {
    request: RunTestsRequestSchema.parse({
      collectionId: collection?.id ?? 'missing',
      environmentId: over.environmentId ?? 'charge-fallback',
      cases: cases.map((c): RunCaseInput => ({ ...c, reviewed: over.reviewed ?? false })),
      includeIntentionalFailure: over.demo ?? false,
    }),
    collection,
    registry,
    syntheticPairwise,
  };
};
function refusal(fn: () => unknown): AppError {
  try {
    fn();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('prepareRun refusals', () => {
  it('unknown collection → 404 NOT_FOUND', () => {
    const err = refusal(() => prepareRun(input(generated(fallback, 'listStations', ['positive']), { collection: undefined })));
    expect([err.status, err.code]).toEqual([404, 'NOT_FOUND']);
  });
  it('unknown environment → 400 UNKNOWN_ENVIRONMENT', () => {
    const err = refusal(() => prepareRun(input(generated(fallback, 'listStations', ['positive']), { environmentId: 'nope' })));
    expect([err.status, err.code]).toEqual([400, 'UNKNOWN_ENVIRONMENT']);
  });
  it('disabled environment → 403 DESTINATION_DENIED', () => {
    const err = refusal(() => prepareRun(input(generated(fallback, 'listStations', ['positive']), { environmentId: 'off' })));
    expect([err.status, err.code, err.message]).toEqual([403, 'DESTINATION_DENIED', 'Environment is disabled']);
  });
  it('case with unknown operation → 400 VALIDATION_FAILED cases.0.operationId', () => {
    const [c] = generated(fallback, 'listStations', ['positive']) as [TestCase];
    const err = refusal(() => prepareRun(input([{ ...c, operationId: 'ghost', request: { ...c.request, operationId: 'ghost' } }])));
    expect([err.status, err.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect(err.details?.[0]).toMatchObject({ path: 'cases.0.operationId', message: 'Unknown operation' });
  });
  it('case whose request names another operation → 400 cases.0.request', () => {
    const [c] = generated(fallback, 'listStations', ['positive']) as [TestCase];
    const err = refusal(() => prepareRun(input([{ ...c, request: { ...c.request, operationId: 'other' } }])));
    expect(err.details?.[0]?.path).toBe('cases.0.request');
  });
  it('case generated for another environment → 400', () => {
    const err = refusal(() => prepareRun(input(generated(fallback, 'listStations', ['positive'], 'live'), { environmentId: 'charge-fallback' })));
    expect([err.status, err.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect(err.details?.[0]?.path).toBe('cases.0.request');
  });
  describe('tampered cases (canonical-case integrity)', () => {
    let positive: TestCase;
    let list: TestCase;
    beforeAll(() => {
      positive = generated(fallback, 'getStation', ['positive'])[0] as TestCase;
      list = generated(fallback, 'listStations', ['positive'])[0] as TestCase;
    });
    it.each<[string, () => TestCase]>([
      ['requiresReview true→false', () => ({ ...positive, requiresReview: false })],
      ['dropped assertion', () => ({ ...list, assertions: list.assertions.slice(1) })],
      ['added credentialRef', () => ({ ...list, request: { ...list.request, credentialRef: 'cred_x' } })],
      ['edited expected status', () => ({ ...list, assertions: [{ type: 'status', expected: 500 }, ...list.assertions.slice(1)] })],
      ['unknown case id', () => ({ ...list, id: 'tc_0000000000000000' })],
    ])('%s → 400', (_name, tamper) => {
      const err = refusal(() => prepareRun(input([tamper()])));
      expect([err.status, err.code]).toEqual([400, 'VALIDATION_FAILED']);
      expect(err.details?.[0]).toMatchObject({ path: 'cases.0', message: 'Case does not match the generated case for this collection and environment' });
    });
    it('lists at most 20 mismatching cases', () => {
      const many = Array.from({ length: 20 }, (_v, i) => ({ ...list, id: `tc_${String(i).padStart(16, '0')}` }));
      expect(refusal(() => prepareRun(input(many))).details).toHaveLength(20);
    });
  });
});

describe('prepareRun', () => {
  it('untampered generated cases pass and keep submission order', () => {
    const lists = generated(fallback, 'listSessions', ['positive']);
    const stations = generated(fallback, 'listStations', ['positive']);
    const prepared = prepareRun(input([...stations, ...lists], { reviewed: true }));
    expect(prepared.items.map((i) => i.testCase.id)).toEqual([...stations, ...lists].map((c) => c.id));
    expect(prepared.items.every((i) => i.reviewed && !i.intentionalFailure)).toBe(true);
    expect(prepared.environment.id).toBe('charge-fallback');
    expect(prepared.items[0]?.operation.id).toBe(stations[0]?.operationId);
  });
  it('accepts a subset of one operation (and ignores the reviewed flag when comparing)', () => {
    const cases = generated(charge, 'list_stations_api_stations_get', ['positive', 'negative', 'boundary'], 'live');
    expect(cases.length).toBeGreaterThan(2);
    const subset = [cases[2] as TestCase, cases[0] as TestCase];
    const prepared = prepareRun({ ...input(subset, { environmentId: 'live', collection: charge, reviewed: true }) });
    expect(prepared.items.map((i) => i.testCase.id)).toEqual(subset.map((c) => c.id));
  });
  it('includeIntentionalFailure appends one demo copy last, derived from the first eligible positive case, status expected 418, same request', () => {
    const lists = generated(fallback, 'listSessions', ['positive']);
    const stations = generated(fallback, 'listStations', ['positive']);
    const prepared = prepareRun(input([...stations, ...lists], { demo: true }));
    const demo = prepared.items.at(-1);
    expect(prepared.items).toHaveLength(stations.length + lists.length + 1);
    expect(demo?.intentionalFailure).toBe(true);
    expect(prepared.items.filter((i) => i.intentionalFailure)).toHaveLength(1);
    const source = stations[0] as TestCase;
    expect(demo?.testCase).toMatchObject({ category: 'positive', requiresReview: false, request: source.request, operationId: source.operationId });
    expect(demo?.testCase.id).toMatch(/^tc_[0-9a-f]{16}$/);
    expect(demo?.testCase.id).not.toBe(source.id);
    expect(demo?.testCase.rationale.startsWith('CH-07 demo: intentional failure, not a Charge defect')).toBe(true);
    const statuses = demo?.testCase.assertions.filter((a) => a.type === 'status');
    expect(statuses).toEqual([{ type: 'status', expected: INTENTIONAL_FAILURE_STATUS }]);
    expect(demo?.testCase.assertions.filter((a) => a.type === 'schema')).toHaveLength(source.assertions.filter((a) => a.type === 'schema').length);
  });
  it('the demo id is deterministic', () => {
    const cases = generated(fallback, 'listStations', ['positive']);
    const a = prepareRun(input(cases, { demo: true })).items.at(-1)?.testCase.id;
    expect(prepareRun(input(cases, { demo: true })).items.at(-1)?.testCase.id).toBe(a);
  });
  it('demo is never derived from negative/boundary cases; none eligible → 400 VALIDATION_FAILED includeIntentionalFailure', () => {
    const cases = generated(charge, 'list_stations_api_stations_get', ['negative', 'boundary'], 'live');
    expect(cases.length).toBeGreaterThan(0);
    const err = refusal(() => prepareRun(input(cases, { demo: true, environmentId: 'live', collection: charge })));
    expect([err.status, err.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect(err.details?.[0]?.path).toBe('includeIntentionalFailure');
    expect(err.details?.[0]?.message).toBe('The intentional-failure demo needs a selected positive GET/HEAD case that needs no review and has a status assertion');
  });
  it('demo skips a submitted negative case and uses the later positive one', () => {
    const negative = generated(charge, 'list_stations_api_stations_get', ['negative'], 'live');
    const positive = generated(charge, 'list_stations_api_stations_get', ['positive'], 'live');
    const prepared = prepareRun(input([...negative, ...positive], { demo: true, environmentId: 'live', collection: charge }));
    expect(prepared.items.at(-1)?.testCase.category).toBe('positive');
  });
  it('demo is never derived from a case that needs review', () => {
    const cases = generated(fallback, 'getStation', ['positive']);
    expect(cases[0]?.requiresReview).toBe(true);
    const err = refusal(() => prepareRun(input(cases, { demo: true, reviewed: true })));
    expect(err.details?.[0]?.path).toBe('includeIntentionalFailure');
  });
});

describe('prepareRun with server-issued AI proposals (D-31)', () => {
  let proposal: TestCase;
  beforeAll(() => {
    const [base] = generated(fallback, 'listStations', ['positive']) as [TestCase];
    proposal = { ...structuredClone(base), id: 'ai_0123456789abcdef', requiresReview: true, rationale: 'MOCK: proposal' };
  });
  const lookup =
    (collectionId = fallback.id) =>
    (id: string) =>
      id === proposal.id ? { collectionId, testCase: structuredClone(proposal) } : undefined;
  const withProposals = (cases: TestCase[], proposals?: ReturnType<typeof lookup>, reviewed = false) => ({ ...input(cases, { reviewed }), ...(proposals === undefined ? {} : { proposals }) });

  it('accepts a stored proposal submitted unchanged and keeps the review flag', () => {
    const prepared = prepareRun(withProposals([proposal], lookup()));
    expect(prepared.items[0]).toMatchObject({ reviewed: false, testCase: { id: proposal.id, requiresReview: true } });
    expect(prepareRun(withProposals([proposal], lookup(), true)).items[0]?.reviewed).toBe(true);
  });
  it.each([
    ['a changed query value', (p: TestCase): TestCase => ({ ...p, request: { ...p.request, queryParams: { page_size: '3' } } })],
    ['a dropped assertion', (p: TestCase): TestCase => ({ ...p, assertions: p.assertions.slice(1) })],
    ['requiresReview:false', (p: TestCase): TestCase => ({ ...p, requiresReview: false })],
    ['a credentialRef', (p: TestCase): TestCase => ({ ...p, request: { ...p.request, credentialRef: 'ref1' } })],
  ])('refuses %s with the mismatch error', (_name, tamper) => {
    const err = refusal(() => prepareRun(withProposals([tamper(proposal)], lookup())));
    expect([err.status, err.code, err.details?.[0]?.path]).toEqual([400, 'VALIDATION_FAILED', 'cases.0']);
  });
  it('refuses an unknown ai_ id and a proposal stored for another collection', () => {
    expect(refusal(() => prepareRun(withProposals([{ ...proposal, id: 'ai_ffffffffffffffff' }], lookup()))).status).toBe(400);
    expect(refusal(() => prepareRun(withProposals([proposal], lookup('other')))).status).toBe(400);
  });
  it('without a lookup an ai_ case is refused exactly as before', () => {
    expect(refusal(() => prepareRun(withProposals([proposal]))).details?.[0]?.path).toBe('cases.0');
  });
  it('never uses a proposal as the CH-07 demo source', () => {
    const err = refusal(() => prepareRun({ ...withProposals([proposal], lookup(), true), request: { ...withProposals([proposal], lookup(), true).request, includeIntentionalFailure: true } }));
    expect(err.details?.[0]?.path).toBe('includeIntentionalFailure');
  });
});
