import type { ApiCollection, ApiOperation, GenerateTestsResponse, TargetConfig, TestCase } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { createCollectionStore } from '../collections/store.js';
import { createInMemoryCredentialStore } from '../security/credentials.js';
import { createTestCaseRepository } from '../test-cases/repository.js';
import { createTestCaseService } from '../test-cases/service.js';
import { mergeGeneratedCases } from './merge.js';

const env: TargetConfig = {
  id: 'env1',
  label: 'Env',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET', 'POST'],
  allowPrivateNetwork: true,
};
const operation = { id: 'GET /things', method: 'GET', path: '/things', tags: [], deprecated: false, security: [], requiresAuth: false, securitySource: 'none', authOptional: false, parameters: [], responses: { '200': { statusCode: '200', content: {} } } } as unknown as ApiOperation;
const collection = {
  id: 'col',
  name: 'col',
  openapiVersion: '3.1.0',
  provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
  securitySchemes: [],
  operations: [operation],
} as unknown as ApiCollection;

const gen = (id: string, over: Partial<TestCase> = {}): TestCase => ({
  id,
  operationId: operation.id,
  category: 'positive',
  request: { operationId: operation.id, environmentId: 'env1', pathParams: {}, queryParams: {}, headers: {} },
  assertions: [{ type: 'status', expected: 200 }],
  requiresReview: false,
  rationale: 'positive baseline: required inputs only; spec documents 200',
  ...over,
});
const response = (cases: TestCase[]): GenerateTestsResponse => ({
  collectionId: 'col',
  operationId: operation.id,
  environmentId: 'env1',
  dataClass: 'synthetic',
  cases,
  warnings: [],
  truncated: false,
});

function setup(maxTotal?: number) {
  const collections = createCollectionStore(20);
  collections.save(collection);
  const repository = createTestCaseRepository(maxTotal === undefined ? {} : { maxTotal });
  let n = 0;
  const service = createTestCaseService({
    repository,
    collections,
    registry: [env],
    credentialStore: createInMemoryCredentialStore(),
    now: () => new Date('2026-12-16T10:00:00.000Z'),
    newId: () => `tcr_${(++n).toString(16).padStart(16, '0')}`,
  });
  const merge = (cases: TestCase[], mergeMode: 'merge' | 'replace-generated' = 'merge') =>
    mergeGeneratedCases({
      collection,
      operation,
      environment: env,
      categories: ['positive'],
      generated: response(cases),
      mergeMode,
      testCases: service,
      now: new Date('2026-12-16T10:00:00.000Z'),
    });
  return { service, merge };
}

describe('mergeGeneratedCases', () => {
  it('creates new generated cases', () => {
    const { service, merge } = setup();
    const out = merge([gen('tc_1'), gen('tc_2', { category: 'negative', assertions: [{ type: 'status', expected: 404 }], requiresReview: true })]);
    expect(out).toMatchObject({ created: 2, refreshed: 0, unchanged: 0, duplicates: 0 });
    expect(out.caseIds).toHaveLength(2);
    const [first, second] = service.listCollection('col');
    expect(first).toMatchObject({
      origin: 'generated',
      authIntent: 'none',
      reviewStatus: 'not-required',
      hasGeneratedBaseline: true,
      name: 'GET /things · positive: positive baseline: required inputs only',
      generation: { kind: 'designer', generatedCaseId: 'tc_1', environmentId: 'env1', categories: ['positive'] },
    });
    expect(second?.reviewStatus).toBe('review-required');
  });

  it('second identical generation is unchanged', () => {
    const { service, merge } = setup();
    const cases = [gen('tc_1')];
    const first = merge(cases);
    const rev = service.get(first.caseIds[0] as string).revision;
    const out = merge(cases);
    expect(out).toMatchObject({ created: 0, unchanged: 1 });
    expect(out.caseIds).toEqual(first.caseIds);
    expect(service.get(first.caseIds[0] as string).revision).toBe(rev);
  });

  it('equal fingerprints are counted as duplicates', () => {
    const { service, merge } = setup();
    const out = merge([gen('tc_1'), gen('tc_2')]);
    expect(out).toMatchObject({ created: 1, duplicates: 1 });
    expect(service.listCollection('col')).toHaveLength(1);
    // against an existing record of another key
    expect(merge([gen('tc_3')])).toMatchObject({ created: 0, duplicates: 1 });
  });

  it('keeps modified generated cases', () => {
    const { service, merge } = setup();
    const id = merge([gen('tc_1')]).caseIds[0] as string;
    service.update(id, { expectedRevision: 1, changes: { assertions: [{ type: 'status', expected: 201 }] } });
    const out = merge([gen('tc_1')]);
    expect(out).toMatchObject({ keptModified: 1, replaced: 0 });
    expect(service.get(id).assertions).toEqual([{ type: 'status', expected: 201 }]);
  });

  it('replace-generated overwrites modified generated and resets review', () => {
    const { service, merge } = setup();
    const id = merge([gen('tc_1')]).caseIds[0] as string;
    service.update(id, { expectedRevision: 1, changes: { assertions: [{ type: 'status', expected: 201 }] } });
    const out = merge([gen('tc_1')], 'replace-generated');
    expect(out).toMatchObject({ replaced: 1, keptModified: 0 });
    const c = service.get(id);
    expect(c.assertions).toEqual([{ type: 'status', expected: 200 }]);
    expect(c).toMatchObject({ modified: false, reviewStatus: 'not-required', approvedAt: null });
    expect(c.revision).toBeGreaterThan(2);
  });

  it('never touches manual cases', () => {
    const { service, merge } = setup();
    const manual = service.create({
      collectionId: 'col',
      operationId: operation.id,
      category: 'positive',
      name: 'mine',
      request: { environmentId: 'env1', pathParams: {}, queryParams: {}, headers: {} },
      authIntent: 'none',
      preconditions: [],
      assertions: [{ type: 'status', expected: 200 }],
    });
    const out = merge([gen('tc_1')], 'replace-generated');
    expect(out).toMatchObject({ created: 1, duplicates: 0 });
    expect(service.get(manual.id)).toEqual(manual);
  });

  it('does not resurrect deleted generated cases unless replace', () => {
    const { service, merge } = setup();
    const id = merge([gen('tc_1')]).caseIds[0] as string;
    service.remove(id, 1);
    expect(merge([gen('tc_1')])).toMatchObject({ skippedDeleted: 1, created: 0 });
    expect(service.listCollection('col')).toHaveLength(0);
    expect(merge([gen('tc_1')], 'replace-generated')).toMatchObject({ created: 1, skippedDeleted: 0 });
    expect(service.listCollection('col')).toHaveLength(1);
  });

  it('refreshes unmodified cases on new baseline data', () => {
    const { service, merge } = setup();
    const id = merge([gen('tc_1')]).caseIds[0] as string;
    const next = gen('tc_1', { request: { ...gen('x').request, headers: { 'x-trace': '7' } } });
    const out = merge([next]);
    expect(out).toMatchObject({ refreshed: 1, created: 0, unchanged: 0 });
    const c = service.get(id);
    expect(c.request.headers).toEqual({ 'x-trace': '7' });
    expect(c.revision).toBe(2);
  });

  it('reports the repository limit with the cases written before it', () => {
    const { merge } = setup(1);
    const out = merge([gen('tc_1'), gen('tc_2', { assertions: [] })]);
    expect(out.limit).toMatchObject({ code: 'TEST_CASE_LIMIT' });
    expect(out.created).toBe(1);
    expect(out.caseIds).toHaveLength(1);
  });
});
