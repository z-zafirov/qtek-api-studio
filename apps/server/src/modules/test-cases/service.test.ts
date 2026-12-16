import type {
  ApiCollection,
  ApiOperation,
  GenerationRecord,
  GenerationSource,
  TargetConfig,
  TestCase,
  TestCaseDraft,
} from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import { createCollectionStore } from '../collections/store.js';
import { createInMemoryCredentialStore } from '../security/credentials.js';
import { createTestCaseRepository } from './repository.js';
import { createTestCaseService } from './service.js';

const env: TargetConfig = {
  id: 'env1',
  label: 'Env',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET', 'POST'],
  allowPrivateNetwork: true,
};
const operation = (id = 'op', extra: Partial<ApiOperation> = {}): ApiOperation =>
  ({
    id,
    method: 'GET',
    path: '/things',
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
const collection = (id = 'col', ops: ApiOperation[] = [operation()]): ApiCollection =>
  ({
    id,
    name: id,
    openapiVersion: '3.1.0',
    provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
    securitySchemes: [],
    operations: ops,
  }) as unknown as ApiCollection;

function setup(max = 20) {
  const collections = createCollectionStore(max);
  collections.save(collection());
  const repository = createTestCaseRepository();
  let t = Date.parse('2026-12-16T10:00:00.000Z');
  let n = 0;
  const service = createTestCaseService({
    repository,
    collections,
    registry: [env],
    credentialStore: createInMemoryCredentialStore(),
    now: () => new Date((t += 1000)),
    newId: () => `tcr_${(++n).toString(16).padStart(16, '0')}`,
  });
  return { service, repository, collections };
}

const draft = (over: Partial<TestCaseDraft> = {}): TestCaseDraft => ({
  collectionId: 'col',
  operationId: 'op',
  category: 'positive',
  name: '  my case  ',
  request: { environmentId: 'env1', pathParams: {}, queryParams: {}, headers: {} },
  authIntent: 'none',
  preconditions: [],
  assertions: [{ type: 'status', expected: 200 }],
  ...over,
});
const baseline = (over: Partial<TestCase> = {}): TestCase => ({
  id: 'tc_1',
  operationId: 'op',
  category: 'positive',
  request: { operationId: 'op', environmentId: 'env1', pathParams: {}, queryParams: {}, headers: {} },
  assertions: [{ type: 'status', expected: 200 }],
  requiresReview: false,
  rationale: 'because',
  ...over,
});
const source = (over: Partial<GenerationSource> = {}): GenerationSource => ({
  kind: 'designer',
  generatedCaseId: 'tc_1',
  environmentId: 'env1',
  categories: ['positive'],
  generatedAt: '2026-12-16T09:00:00.000Z',
  ...over,
});
const generated = (service: ReturnType<typeof setup>['service'], b = baseline(), s = source()) =>
  service.create(draft({ request: { environmentId: 'env1', pathParams: {}, queryParams: {}, headers: {} } }), {
    origin: 'generated',
    generation: s,
    baseline: b,
    reviewStatus: 'not-required',
  });

describe('test-case service', () => {
  it('create manual sets provenance and review-required', () => {
    const { service } = setup();
    const c = service.create(draft());
    expect(c).toMatchObject({
      id: 'tcr_0000000000000001',
      name: 'my case',
      origin: 'manual',
      generation: null,
      revision: 1,
      modified: false,
      hasGeneratedBaseline: false,
      reviewStatus: 'review-required',
      requiresReview: true,
      duplicatedFrom: null,
      approvedAt: null,
      approvedRevision: null,
    });
    expect(c.request.operationId).toBe('op');
    expect(c.createdAt).toBe(c.updatedAt);
    expect(c.validation.valid).toBe(true);
  });

  it('rejects an invalid definition with 400 and a missing collection with 404', () => {
    const { service, repository } = setup();
    const bad = draft({ request: { environmentId: 'nope', pathParams: {}, queryParams: {}, headers: {} } });
    expect(() => service.create(bad)).toThrowError(expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED', message: 'Test case definition is invalid' }));
    expect(() => service.create(draft({ collectionId: 'gone' }))).toThrowError(expect.objectContaining({ status: 404, message: 'Collection not found' }));
    expect(repository.count()).toBe(0);
  });

  it('edit manual bumps revision', () => {
    const { service } = setup();
    const c = service.create(draft());
    const u = service.update(c.id, { expectedRevision: 1, changes: { name: 'renamed' } });
    expect(u.revision).toBe(2);
    expect(u.name).toBe('renamed');
    expect(u.updatedAt > c.updatedAt).toBe(true);
    expect(u.modified).toBe(false);
  });

  it('edit generated sets modified and resets review', () => {
    const { service } = setup();
    const g = generated(service);
    expect(g.reviewStatus).toBe('not-required');
    expect(g.requiresReview).toBe(false);
    const u = service.update(g.id, { expectedRevision: 1, changes: { assertions: [{ type: 'status', expected: 201 }] } });
    expect(u).toMatchObject({ modified: true, reviewStatus: 'review-required', requiresReview: true, revision: 2 });
  });

  it('metadata-only edit keeps approval', () => {
    const { service } = setup();
    const a = service.approve(service.create(draft()).id, { expectedRevision: 1 });
    const u = service.update(a.id, { expectedRevision: a.revision, changes: { notes: 'n', description: 'd' } });
    expect(u).toMatchObject({ reviewStatus: 'approved', approvedAt: a.approvedAt, approvedRevision: a.approvedRevision, notes: 'n' });
    expect(u.revision).toBe(a.revision + 1);
  });

  it('material edit resets approval', () => {
    const { service } = setup();
    const a = service.approve(service.create(draft()).id, { expectedRevision: 1 });
    const u = service.update(a.id, { expectedRevision: a.revision, changes: { assertions: [{ type: 'status', expected: 404 }] } });
    expect(u).toMatchObject({ reviewStatus: 'review-required', approvedAt: null, approvedRevision: null });
  });

  it('no-op update does not bump', () => {
    const { service } = setup();
    const c = service.create(draft());
    const u = service.update(c.id, { expectedRevision: 1, changes: { assertions: [{ type: 'status', expected: 200 }], name: 'my case' } });
    expect(u.revision).toBe(1);
    expect(u.updatedAt).toBe(c.updatedAt);
  });

  it('stale expectedRevision is 409 REVISION_CONFLICT', () => {
    const { service } = setup();
    const c = service.create(draft());
    service.update(c.id, { expectedRevision: 1, changes: { name: 'x' } });
    try {
      service.update(c.id, { expectedRevision: 1, changes: { name: 'y' } });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect(e).toMatchObject({ status: 409, code: 'REVISION_CONFLICT', message: 'Test case changed since revision 1; reload it' });
    }
  });

  it('duplicate gets new id, manual origin, duplicatedFrom', () => {
    const { service } = setup();
    const g = generated(service);
    const d = service.duplicate(g.id, { expectedRevision: 1 });
    expect(d).toMatchObject({
      origin: 'manual',
      generation: null,
      duplicatedFrom: { id: g.id, revision: 1 },
      reviewStatus: 'review-required',
      revision: 1,
      hasGeneratedBaseline: false,
      name: 'my case (copy)',
    });
    expect(d.id).not.toBe(g.id);
    const long = service.create(draft({ name: 'x'.repeat(120) }));
    expect(service.duplicate(long.id, { expectedRevision: 1 }).name).toHaveLength(120);
  });

  it('delete removes and get is 404', () => {
    const { service } = setup();
    const c = service.create(draft());
    expect(service.remove(c.id, 1)).toEqual({ id: c.id, revision: 1, deleted: true });
    expect(() => service.get(c.id)).toThrowError(expect.objectContaining({ status: 404, code: 'NOT_FOUND' }));
  });

  it('approve refuses zero assertions', () => {
    const { service } = setup();
    const c = service.create(draft({ assertions: [] }));
    expect(() => service.approve(c.id, { expectedRevision: 1 })).toThrowError(
      expect.objectContaining({ status: 400, message: 'A case with no assertions cannot be approved' }),
    );
  });

  it('approve refuses invalid definition', () => {
    const { service, collections } = setup();
    const c = service.create(draft());
    collections.save(collection('col', [operation('other')]));
    expect(() => service.approve(c.id, { expectedRevision: 1 })).toThrowError(
      expect.objectContaining({ status: 400, message: 'Fix the definition errors before approving' }),
    );
  });

  it('approve sets approvedRevision', () => {
    const { service } = setup();
    const c = service.create(draft());
    const a = service.approve(c.id, { expectedRevision: 1 });
    expect(a).toMatchObject({ reviewStatus: 'approved', revision: 2, approvedRevision: 2 });
    expect(a.approvedAt).toBe(a.updatedAt);
  });

  it('reset restores generator baseline', () => {
    const { service } = setup();
    const g = generated(service);
    const u = service.update(g.id, { expectedRevision: 1, changes: { assertions: [{ type: 'status', expected: 500 }] } });
    const r = service.resetToGenerated(g.id, { expectedRevision: u.revision });
    expect(r).toMatchObject({ modified: false, revision: 3, reviewStatus: 'not-required', approvedAt: null, authIntent: 'none', preconditions: [] });
    expect(r.assertions).toEqual([{ type: 'status', expected: 200 }]);
    const m = service.create(draft());
    expect(() => service.resetToGenerated(m.id, { expectedRevision: 1 })).toThrowError(
      expect.objectContaining({ status: 400, message: 'Only generated cases can be reset' }),
    );
  });

  it('reset restores operationId after an operationId edit', () => {
    const { service, collections } = setup();
    collections.save(collection('col', [operation('op'), operation('op2')]));
    const g = generated(service);
    const u = service.update(g.id, { expectedRevision: 1, changes: { operationId: 'op2' } });
    expect(u.operationId).toBe('op2');
    const r = service.resetToGenerated(g.id, { expectedRevision: u.revision });
    expect(r.operationId).toBe('op');
    expect(r.request.operationId).toBe('op');
    expect(r.modified).toBe(false);
  });

  it('refuses deeply nested bodies and assertions with 400, never a throw', () => {
    const { service } = setup();
    const nested = JSON.parse('['.repeat(3000) + ']'.repeat(3000)) as unknown;
    const bad = draft({ assertions: [{ type: 'json-equals', path: '', expected: nested }] });
    expect(() => service.create(bad)).toThrowError(expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED' }));
    const ok = service.create(draft());
    expect(() => service.update(ok.id, { expectedRevision: 1, changes: { assertions: bad.assertions } })).toThrowError(
      expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED' }),
    );
    expect(service.validate(bad).valid).toBe(false);
  });

  it('validate answers 404 for an unknown collection', () => {
    const { service } = setup();
    expect(() => service.validate(draft({ collectionId: 'nope' }))).toThrowError(expect.objectContaining({ status: 404 }));
  });

  it('validation is recomputed when the operation disappears', () => {
    const { service, collections } = setup();
    const c = service.create(draft());
    expect(service.get(c.id).validation.valid).toBe(true);
    collections.save(collection('col', [operation('other')]));
    const after = service.get(c.id).validation;
    expect(after.valid).toBe(false);
    expect(after.issues.some((i) => i.code === 'unknown-operation')).toBe(true);
    expect(service.getRevision({ id: c.id, revision: 1 })?.validation.valid).toBe(false);
    expect(service.getRevision({ id: c.id, revision: 2 })).toBeUndefined();
  });

  it('pairwise coverage recomputed after editing a pairwise case', () => {
    const { service } = setup();
    const factors = [
      { name: 'a', values: ['1', '2'] },
      { name: 'b', values: ['x', 'y'] },
    ];
    const rows = [['1', 'x'], ['1', 'y'], ['2', 'x'], ['2', 'y']];
    const cases = rows.map((row, i) =>
      generated(service, baseline({ id: `tc_${i}`, category: 'pairwise' }), source({ generatedCaseId: `tc_${i}`, categories: ['pairwise'], pairwiseRow: row })),
    );
    const record: GenerationRecord = {
      collectionId: 'col',
      environmentId: 'env1',
      operationId: 'op',
      categories: ['pairwise'],
      generatedAt: '2026-12-16T09:00:00.000Z',
      generatedCases: 4,
      modifiedCases: 0,
      stale: false,
      pairwise: { source: 'documented', label: 'l', factors, rows, required: 4, covered: 4, missing: [] },
    };
    service.recordGeneration(record);
    expect(service.generationRecords('col')[0]).toMatchObject({ generatedCases: 4, modifiedCases: 0, stale: false, pairwise: { covered: 4 } });
    const first = cases[0];
    if (first === undefined) throw new Error('no case');
    service.update(first.id, { expectedRevision: 1, changes: { assertions: [{ type: 'status', expected: 418 }] } });
    const [g] = service.listCollection('col').length === 4 ? service.generationRecords('col') : [];
    expect(g).toMatchObject({ generatedCases: 3, modifiedCases: 1, stale: true, pairwise: { covered: 3 } });
    expect(service.list({ collectionId: 'col' }).generation).toHaveLength(1);
  });

  it('evicted collection drops its cases', () => {
    const { service, repository, collections } = setup(1);
    service.create(draft());
    collections.save(collection('col2'));
    expect(repository.count()).toBe(1);
    expect(() => service.list({ collectionId: 'col' })).toThrowError(expect.objectContaining({ status: 404, code: 'NOT_FOUND' }));
    expect(repository.count()).toBe(0);
  });

  it('refresh keeps a modified case and replace overwrites it', () => {
    const { service } = setup();
    const g = generated(service);
    const edited = service.update(g.id, { expectedRevision: 1, changes: { assertions: [{ type: 'status', expected: 500 }] } });
    const next = baseline({ assertions: [{ type: 'status', expected: 204 }] });
    const refreshed = service.refreshGenerated(g.id, next, source());
    expect(refreshed.assertions).toEqual([{ type: 'status', expected: 500 }]);
    expect(refreshed.revision).toBe(edited.revision);
    expect(service.resetToGenerated(g.id, { expectedRevision: refreshed.revision }).assertions).toEqual([{ type: 'status', expected: 204 }]);
    const replaced = service.replaceGenerated(g.id, baseline(), source());
    expect(replaced).toMatchObject({ modified: false, assertions: [{ type: 'status', expected: 200 }] });
  });

  it('refuses a reset to an unsafe baseline and leaves the edited case untouched', () => {
    const { service } = setup();
    const g = generated(service);
    const edited = service.update(g.id, { expectedRevision: 1, changes: { assertions: [{ type: 'status', expected: 500 }] } });
    const unsafe = baseline({
      request: { operationId: 'op', environmentId: 'env1', pathParams: {}, queryParams: { [['tok', 'en'].join('')]: 'abcd1234xyz' }, headers: {} },
    });
    service.refreshGenerated(g.id, unsafe, source());
    expect(() => service.resetToGenerated(g.id, { expectedRevision: edited.revision })).toThrowError(
      expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED' }),
    );
    const after = service.get(g.id);
    expect(after.revision).toBe(edited.revision);
    expect(after.assertions).toEqual([{ type: 'status', expected: 500 }]);
  });

  it('tombstones follow deletion of a generated case', () => {
    const { service } = setup();
    const g = generated(service);
    expect(service.findGenerated('col', 'env1', 'tc_1')?.id).toBe(g.id);
    service.remove(g.id, 1);
    expect(service.isTombstoned('col', 'env1', 'tc_1')).toBe(true);
    service.clearTombstone('col', 'env1', 'tc_1');
    expect(service.isTombstoned('col', 'env1', 'tc_1')).toBe(false);
  });
});
