import type { ApiCollection, ApiOperation, BulkGenerateTestsRequest, TargetConfig, TestCase } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { createCollectionStore } from '../collections/store.js';
import { createInMemoryCredentialStore } from '../security/credentials.js';
import { createTestCaseRepository } from '../test-cases/repository.js';
import { createTestCaseService } from '../test-cases/service.js';
import { generateForCollection, type BulkGenerateDeps } from './bulk.js';
import { designTests } from './index.js';
import type { SyntheticPairwiseFixture } from './synthetic-fixture.js';

const env: TargetConfig = {
  id: 'env1',
  label: 'Env',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET', 'POST'],
  allowPrivateNetwork: true,
};
const synthetic: SyntheticPairwiseFixture = {
  label: 'FALLBACK',
  'x-fixture': { kind: 'synthetic-fallback', verified: false },
  factors: [
    { name: 'a', values: ['1', '2'] },
    { name: 'b', values: ['x', 'y'] },
  ],
};
const op = (method: 'GET' | 'POST', path: string, extra: Partial<ApiOperation> = {}): ApiOperation =>
  ({
    id: `${method} ${path}`,
    method,
    path,
    tags: [],
    deprecated: false,
    security: [],
    requiresAuth: false,
    securitySource: 'none',
    authOptional: false,
    parameters: [],
    responses: { '200': { statusCode: '200', content: {} } },
    ...extra,
  }) as unknown as ApiOperation;
const makeCollection = (ops: ApiOperation[]): ApiCollection =>
  ({
    id: 'col',
    name: 'col',
    openapiVersion: '3.1.0',
    provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
    securitySchemes: [],
    operations: ops,
  }) as unknown as ApiCollection;

const defaultOps = (): ApiOperation[] => [
  op('GET', '/a', { tags: ['t'] }),
  op('POST', '/a', { tags: ['t'] }),
  op('GET', '/b'),
];

function setup(ops: ApiOperation[] = defaultOps(), extra: Partial<BulkGenerateDeps> = {}) {
  const collections = createCollectionStore(20);
  collections.save(makeCollection(ops));
  let n = 0;
  const testCases = createTestCaseService({
    repository: createTestCaseRepository(),
    collections,
    registry: [env],
    credentialStore: createInMemoryCredentialStore(),
    now: () => new Date('2026-12-16T10:00:00.000Z'),
    newId: () => `tcr_${(++n).toString(16).padStart(16, '0')}`,
  });
  const deps: BulkGenerateDeps = { collections, registry: [env], syntheticPairwise: synthetic, testCases, clock: () => 0, ...extra };
  return { deps, testCases };
}
const req = (over: Partial<BulkGenerateTestsRequest> = {}): BulkGenerateTestsRequest => ({
  collectionId: 'col',
  environmentId: 'env1',
  scope: { kind: 'collection' },
  categories: ['positive'],
  mergeMode: 'merge',
  ...over,
});

/** A design seam returning `count` distinct cases per operation. */
const fakeDesign =
  (count: number): typeof designTests =>
  (input) => ({
    collectionId: input.collection.id,
    operationId: input.operation.id,
    environmentId: input.environment.id,
    dataClass: 'synthetic',
    cases: Array.from({ length: count }, (_, i): TestCase => ({
      id: `tc_${input.operation.id}_${i}`,
      operationId: input.operation.id,
      category: 'positive',
      request: { operationId: input.operation.id, environmentId: input.environment.id, pathParams: {}, queryParams: {}, headers: { 'x-n': String(i) } },
      assertions: [{ type: 'status', expected: 200 }],
      requiresReview: false,
      rationale: 'fake',
    })),
    warnings: [],
    truncated: false,
  });

describe('generateForCollection', () => {
  it('skips a refused case with a warning, keeps the others and does not fail the operation', () => {
    const secret = ['pass', 'word'].join('');
    const { deps, testCases } = setup([op('POST', '/login', { requestSchema: { required: false, content: { 'application/json': {} } } })]);
    const base = fakeDesign(2);
    const design: typeof designTests = (input) => {
      const out = base(input);
      const [first, second] = out.cases;
      if (first === undefined || second === undefined) return out;
      return { ...out, cases: [first, { ...second, request: { ...second.request, body: { [secret]: 'pw123456pw' } } }] };
    };
    const res = generateForCollection(req(), { ...deps, design });
    const r = res.operations[0];
    expect(r).toMatchObject({ status: 'generated', created: 1 });
    expect(r?.caseIds).toHaveLength(1);
    expect(r?.warnings.some((w) => w.code === 'case-rejected')).toBe(true);
    expect(testCases.listCollection('col')).toHaveLength(1);
    expect(generateForCollection(req(), { ...deps, design }).operations[0]).toMatchObject({ status: 'generated', created: 0, unchanged: 1 });
  });

  it('refuses a refresh that would store an unsafe baseline and keeps the stored case unchanged (reset is covered in the service tests)', () => {
    const secret = ['pass', 'word'].join('');
    const { deps, testCases } = setup([op('POST', '/login', { requestSchema: { required: false, content: { 'application/json': {} } } })]);
    const base = fakeDesign(1);
    const unsafe: typeof designTests = (input) => {
      const out = base(input);
      return { ...out, cases: out.cases.map((c) => ({ ...c, request: { ...c.request, body: { [secret]: 'pw123456pw' } } })) };
    };
    generateForCollection(req(), { ...deps, design: base });
    const before = testCases.listCollection('col')[0];
    const res = generateForCollection(req(), { ...deps, design: unsafe });
    expect(res.operations[0]?.warnings.some((w) => w.code === 'case-rejected')).toBe(true);
    expect(res.operations[0]?.refreshed).toBe(0);
    const after = testCases.listCollection('col')[0];
    expect(after?.request).toEqual(before?.request);
    expect(after?.validation.valid).toBe(true);
  });

  it('uses the injected clock for generatedAt', () => {
    const { deps, testCases } = setup(defaultOps(), { now: () => new Date('2030-01-02T03:04:05.000Z') });
    generateForCollection(req(), deps);
    expect(testCases.listCollection('col')[0]?.generation?.generatedAt).toBe('2030-01-02T03:04:05.000Z');
  });

  it('single operation', () => {
    const { deps } = setup();
    const res = generateForCollection(req({ scope: { kind: 'operations', operationIds: ['GET /b'] } }), deps);
    expect(res.operations.map((o) => o.operationId)).toEqual(['GET /b']);
    expect(res).toMatchObject({ collectionId: 'col', environmentId: 'env1', dataClass: 'synthetic', incomplete: false });
    expect(res.operations[0]).toMatchObject({ status: 'generated', generated: 1, created: 1, method: 'GET', path: '/b' });
  });

  it('several operations', () => {
    const { deps } = setup();
    const res = generateForCollection(req({ scope: { kind: 'operations', operationIds: ['GET /b', 'GET /a', 'GET /b'] } }), deps);
    expect(res.operations.map((o) => o.operationId)).toEqual(['GET /a', 'GET /b']);
  });

  it('tag scope', () => {
    const { deps } = setup();
    const res = generateForCollection(req({ scope: { kind: 'tag', tag: 't' } }), deps);
    expect(res.operations.map((o) => o.operationId)).toEqual(['GET /a', 'POST /a']);
    expect(() => generateForCollection(req({ scope: { kind: 'tag', tag: 'nope' } }), deps)).toThrowError(
      expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED', message: 'No operation has tag nope' }),
    );
  });

  it('whole collection', () => {
    const { deps, testCases } = setup();
    const res = generateForCollection(req(), deps);
    expect(res.summary).toMatchObject({ selected: 3, processed: 3, created: 3, totalCases: 3, deferred: 0 });
    expect(testCases.listCollection('col')).toHaveLength(3);
  });

  it('unknown or stale id is 400 and nothing is generated', () => {
    const { deps, testCases } = setup();
    let caught: unknown;
    try {
      generateForCollection(req({ scope: { kind: 'operations', operationIds: ['GET /a', 'GET /gone'] } }), deps);
    } catch (e) {
      caught = e;
    }
    expect(caught).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', message: 'Unknown or stale operation ids', details: [{ path: 'scope.operationIds.1' }] });
    expect(testCases.listCollection('col')).toHaveLength(0);
  });

  it('rejects unknown collection, environment and out-of-scope overrides', () => {
    const { deps } = setup();
    expect(() => generateForCollection(req({ collectionId: 'zzz' }), deps)).toThrowError(expect.objectContaining({ status: 404, message: 'Collection not found' }));
    expect(() => generateForCollection(req({ environmentId: 'zzz' }), deps)).toThrowError(expect.objectContaining({ code: 'UNKNOWN_ENVIRONMENT' }));
    expect(() =>
      generateForCollection(req({ scope: { kind: 'operations', operationIds: ['GET /a'] }, overrides: [{ operationId: 'GET /b' }] }), deps),
    ).toThrowError(expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED' }));
  });

  it('methods on the same path are distinct results', () => {
    const { deps } = setup();
    const res = generateForCollection(req(), deps);
    const same = res.operations.filter((o) => o.path === '/a');
    expect(same.map((o) => o.method)).toEqual(['GET', 'POST']);
    expect(new Set(same.flatMap((o) => o.caseIds)).size).toBe(2);
  });

  it('per-operation assertions kept', () => {
    const { deps, testCases } = setup([
      op('GET', '/a', { responses: { '200': { statusCode: '200', content: {} } } }),
      op('GET', '/b', { responses: { '201': { statusCode: '201', content: {} } } }),
    ]);
    generateForCollection(req(), deps);
    const byOp = Object.fromEntries(testCases.listCollection('col').map((c) => [c.operationId, c.assertions]));
    expect(byOp['GET /a']).toEqual([{ type: 'status', expected: 200 }]);
    expect(byOp['GET /b']).toEqual([{ type: 'status', expected: 201 }]);
  });

  it('applies per-operation overrides', () => {
    const { deps } = setup([op('GET', '/a', { parameters: [{ name: 'id', in: 'path', required: true, serialization: { supported: true }, schema: { type: 'string' } }] as unknown as ApiOperation['parameters'] })]);
    const res = generateForCollection(req({ overrides: [{ operationId: 'GET /a', baselineData: { pathParams: { id: '7' } } }] }), deps);
    expect(res.operations[0]?.status).toBe('generated');
    expect(deps.testCases.listCollection('col')[0]?.request.pathParams).toEqual({ id: '7' });
  });

  it('one failing operation does not stop the rest', () => {
    const real = fakeDesign(1);
    const { deps } = setup(defaultOps(), {
      design: (input) => {
        if (input.operation.id === 'POST /a') throw new Error('secret stack detail');
        return real(input);
      },
    });
    const res = generateForCollection(req(), deps);
    expect(res.operations.map((o) => o.status)).toEqual(['generated', 'failed', 'generated']);
    expect(res.operations[1]?.error).toEqual({ code: 'INTERNAL_ERROR', message: 'Generation failed for this operation' });
    expect(JSON.stringify(res)).not.toContain('secret');
    expect(res).toMatchObject({ incomplete: true, summary: { failed: 1, processed: 3 } });
  });

  it('aggregate case limit defers with exact count and keeps generated', () => {
    const { deps, testCases } = setup(defaultOps(), { design: fakeDesign(3) });
    const res = generateForCollection(req({ limits: { maxCases: 7 } }), deps);
    expect(res.operations.map((o) => o.status)).toEqual(['generated', 'generated', 'deferred']);
    expect(res.operations[2]?.reason).toBe('aggregate case limit 7 reached (3 would be added)');
    expect(res).toMatchObject({ incomplete: true, remainingOperationIds: ['GET /b'] });
    expect(testCases.listCollection('col')).toHaveLength(6);
  });

  it('operation limit defers the rest and lists remainingOperationIds', () => {
    const { deps } = setup();
    const res = generateForCollection(req({ limits: { maxOperations: 2 } }), deps);
    expect(res.operations.map((o) => o.status)).toEqual(['generated', 'generated', 'deferred']);
    expect(res.operations[2]?.reason).toBe('operation limit 2 per request');
    expect(res.remainingOperationIds).toEqual(['GET /b']);
    expect(res.incomplete).toBe(true);
  });

  it('time budget defers with fake clock', () => {
    let t = 0;
    const { deps } = setup(defaultOps(), { clock: () => t, design: (input) => { t += 3000; return fakeDesign(1)(input); } });
    const res = generateForCollection(req(), deps);
    expect(res.operations.map((o) => o.status)).toEqual(['generated', 'generated', 'deferred']);
    expect(res.operations[2]?.reason).toBe('time budget 5000 ms reached');
    expect(res.summary.durationMs).toBe(6000);
  });

  it('defers on repository capacity and keeps what was merged', () => {
    const collections = createCollectionStore(20);
    collections.save(makeCollection(defaultOps()));
    const testCases = createTestCaseService({
      repository: createTestCaseRepository({ maxTotal: 1 }),
      collections,
      registry: [env],
      credentialStore: createInMemoryCredentialStore(),
      now: () => new Date('2026-12-16T10:00:00.000Z'),
    });
    const res = generateForCollection(req(), { collections, registry: [env], syntheticPairwise: synthetic, testCases, clock: () => 0 });
    expect(res.operations.map((o) => o.status)).toEqual(['generated', 'deferred', 'deferred']);
    expect(res.operations[1]?.reason).toBe('test case repository is full (1)');
    expect(testCases.listCollection('col')).toHaveLength(1);
  });

  it('pairwise reported per operation only', () => {
    const { deps } = setup([op('GET', '/a'), op('GET', '/b')]);
    const res = generateForCollection(req({ categories: ['pairwise'] }), deps);
    expect(res).not.toHaveProperty('pairwise');
    for (const o of res.operations) expect(o.pairwise?.source).toBe('synthetic-fixture');
    expect(res.operations[0]).toMatchObject({ status: 'no-applicable-cases' });
    expect(deps.testCases.generationRecords('col')).toHaveLength(2);
  });

  it('summary counts are consistent', () => {
    const { deps } = setup();
    const first = generateForCollection(req({ categories: ['positive', 'negative'] }), deps);
    const s = first.summary;
    expect(s.processed + s.deferred).toBe(s.selected);
    expect(s.withCases + s.withoutApplicable + s.failed).toBe(s.processed);
    expect(s.totalCases).toBe(first.operations.reduce((a, o) => a + o.generated, 0));
    expect(s.perCategory.positive).toBe(3);
    const second = generateForCollection(req({ categories: ['positive', 'negative'] }), deps);
    expect(second.summary.created).toBe(0);
    expect(second.operations.every((o) => o.unchanged === o.generated)).toBe(true);
  });

  it('currentlyEligible is null without eligibility function', () => {
    const { deps } = setup();
    expect(generateForCollection(req(), deps).summary.currentlyEligible).toBeNull();
    const withFn = generateForCollection(req(), { ...deps, isCurrentlyEligible: (c) => c.operationId !== 'GET /b' });
    expect(withFn.summary.currentlyEligible).toBe(2);
  });
});
