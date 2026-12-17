import {
  PreflightResponseSchema,
  type ApiCollection,
  type ApiOperation,
  type PreflightRequest,
  type TargetConfig,
  type TestCaseDraft,
} from '@studio/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../http/errors.js';
import { createCollectionStore } from '../collections/store.js';
import type { AuthManager } from '../security/auth-manager.js';
import { createAuthorizationPolicy } from '../security/authorization-policy.js';
import { createInMemoryCredentialStore } from '../security/credentials.js';
import { createTestCaseRepository } from '../test-cases/repository.js';
import { createTestCaseService } from '../test-cases/service.js';
import { preflight } from './preflight.js';

const ENV: TargetConfig = {
  id: 'env1',
  label: 'Env',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET', 'HEAD', 'OPTIONS', 'POST'],
  allowPrivateNetwork: true,
};

const operation = (id: string, method: ApiOperation['method'] = 'GET'): ApiOperation =>
  ({
    id,
    method,
    path: `/${id}`,
    tags: [],
    deprecated: false,
    security: [],
    requiresAuth: false,
    securitySource: 'none',
    authOptional: false,
    parameters: [],
    responses: { '200': { statusCode: '200', content: {} } },
  }) as unknown as ApiOperation;

const collection = (id: string): ApiCollection =>
  ({
    id,
    title: id,
    version: '1',
    openapiVersion: '3.1.0',
    provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
    securitySchemes: [],
    operations: [operation('op'), operation('other'), operation('post', 'POST')],
  }) as unknown as ApiCollection;

const auth: Pick<AuthManager, 'resolve' | 'isTokenOperation' | 'profiles'> = {
  profiles: () => [],
  isTokenOperation: () => false,
  resolve: (_r, b) => ({ ok: true, scheme: b.scheme, headerValue: 'X', secrets: [] }),
};

function setup(registry: readonly TargetConfig[] = [ENV]) {
  const collections = createCollectionStore(20);
  collections.save(collection('col'));
  collections.save(collection('col2'));
  const repository = createTestCaseRepository();
  let n = 0;
  const testCases = createTestCaseService({
    repository,
    collections,
    registry,
    credentialStore: createInMemoryCredentialStore(),
    now: () => new Date('2026-12-16T10:00:00.000Z'),
    newId: () => `tcr_${(++n).toString(16).padStart(16, '0')}`,
  });
  const deps = { testCases, collections, registry, policy: createAuthorizationPolicy([]), auth };
  const draft = (over: Partial<TestCaseDraft> = {}): TestCaseDraft => ({
    collectionId: 'col',
    operationId: 'op',
    category: 'positive',
    name: 'case',
    request: { environmentId: 'env1', pathParams: {}, queryParams: {}, headers: {} },
    authIntent: 'none',
    preconditions: [],
    assertions: [{ type: 'status', expected: 200 }],
    ...over,
  });
  const approved = (over: Partial<TestCaseDraft> = {}) => {
    const c = testCases.create(draft(over));
    return testCases.approve(c.id, { expectedRevision: c.revision });
  };
  const request = (selection: PreflightRequest['selection'], collectionId = 'col'): PreflightRequest => ({
    collectionId,
    environmentId: 'env1',
    selection,
  });
  return { deps, testCases, approved, draft, request };
}

const refOf = (c: { id: string; revision: number }) => ({ id: c.id, revision: c.revision });

describe('preflight', () => {
  it('all covers every stored case, not a page', () => {
    const { deps, approved, request } = setup();
    for (let i = 0; i < 45; i++) approved({ name: `c${i}` });
    const res = preflight(request({ kind: 'all' }), deps);
    expect(PreflightResponseSchema.safeParse(res).success).toBe(true);
    expect(res.summary).toMatchObject({ total: 45, selected: 45, executable: 45 });
    expect(res.cases).toHaveLength(45);
  });

  it('counts equal per-case buckets', () => {
    const { deps, approved, testCases, draft, request } = setup();
    approved();
    testCases.create(draft({ name: 'unapproved' }));
    approved({ operationId: 'post', name: 'post', request: { environmentId: 'env1', pathParams: {}, queryParams: {}, headers: {} } });
    const res = preflight(request({ kind: 'all' }), deps);
    const count = (b: string) => res.cases.filter((c) => c.buckets.includes(b as never)).length;
    expect(res.summary.reviewRequired).toBe(count('review-required'));
    expect(res.summary.reviewRequired).toBe(1);
    expect(res.summary.authBlocked).toBe(count('auth-blocked'));
    expect(res.summary.policyBlocked).toBe(count('policy-blocked'));
    expect(res.summary.unresolvedPrecondition).toBe(count('unresolved-precondition'));
    expect(res.summary.invalid).toBe(count('invalid'));
    expect(res.summary.stale).toBe(count('stale'));
    expect(res.summary.missingApprovals).toBe(1);
    expect(res.summary.stateChangingOps).toBe(1);
    expect(res.eligibleRefs).toHaveLength(res.summary.executable);
  });

  it('45 eligible gives 3 batches 20/20/5 with exact count message', () => {
    const { deps, approved, request } = setup();
    for (let i = 0; i < 45; i++) approved({ name: `c${i}` });
    const res = preflight(request({ kind: 'all' }), deps);
    expect(res.batchPlan.required).toBe(true);
    expect(res.batchPlan.batches.map((b) => b.length)).toEqual([20, 20, 5]);
    expect(res.batchPlan.message).toBe('45 eligible cases exceed the run limit of 20; run 3 batches of at most 20, one at a time');
    expect(res.batchPlan.batches.flat()).toEqual(res.eligibleRefs);
    expect(res.limits).toMatchObject({ maxCasesPerRun: 20, retries: 0, sequential: true, maxBatches: 50 });
  });

  it('a selection that fits needs one run', () => {
    const { deps, approved, request } = setup();
    approved();
    const res = preflight(request({ kind: 'all' }), deps);
    expect(res.batchPlan).toMatchObject({ required: false, message: '1 eligible cases fit in one run' });
    expect(res.warnings).toContain('Storage is in memory; cases and runs are lost on restart');
  });

  it('stale and deleted refs reported, not eligible', () => {
    const { deps, approved, testCases, request } = setup();
    const changed = approved({ name: 'changed' });
    const gone = approved({ name: 'gone' });
    const fine = approved({ name: 'fine' });
    const old = refOf(changed);
    testCases.update(changed.id, { expectedRevision: changed.revision, changes: { name: 'renamed' } });
    const now = testCases.get(changed.id).revision;
    testCases.remove(gone.id, gone.revision);
    const res = preflight(request({ kind: 'refs', refs: [old, refOf(gone), refOf(fine)] }), deps);
    const [a, b, c] = res.cases;
    expect(a?.reasons[0]).toEqual({ reason: 'revision-changed', message: `Case changed since revision ${old.revision} (now ${now}); reload` });
    expect(a?.buckets).toEqual(['stale']);
    expect(b?.reasons[0]?.reason).toBe('case-deleted');
    expect(b?.buckets).toEqual(['stale']);
    expect(c?.executable).toBe(true);
    expect(res.summary.stale).toBe(2);
    expect(res.eligibleRefs).toEqual([refOf(fine)]);
    expect(PreflightResponseSchema.safeParse(res).success).toBe(true);
  });

  it('other-collection ref is 400', () => {
    const { deps, approved, request } = setup();
    const other = approved({ collectionId: 'col2' });
    let err: unknown;
    try {
      preflight(request({ kind: 'refs', refs: [refOf(other)] }), deps);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect((err as AppError).details).toEqual([{ path: 'selection.refs.0', message: 'Case belongs to another collection' }]);
  });

  it('operation filter and unknown op id', () => {
    const { deps, approved, request } = setup();
    approved({ name: 'a' });
    approved({ name: 'b', operationId: 'other' });
    const res = preflight(request({ kind: 'all', operationIds: ['other'] }), deps);
    expect(res.cases.map((c) => c.operationId)).toEqual(['other']);
    expect(res.summary).toMatchObject({ total: 2, selected: 1 });
    expect(() => preflight(request({ kind: 'all', operationIds: ['nope'] }), deps)).toThrow(
      expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED', message: 'Unknown or stale operation ids' }),
    );
  });

  it('unknown collection is 404 and unknown environment is 400', () => {
    const { deps, request } = setup();
    expect(() => preflight(request({ kind: 'all' }, 'missing'), deps)).toThrow(
      expect.objectContaining({ status: 404, code: 'NOT_FOUND', message: 'Collection not found' }),
    );
    expect(() => preflight({ ...request({ kind: 'all' }), environmentId: 'zzz' }, deps)).toThrow(
      expect.objectContaining({ status: 400, code: 'UNKNOWN_ENVIRONMENT' }),
    );
  });

  it('a disabled environment blocks every case instead of refusing', () => {
    const disabled: TargetConfig = { id: 'env1', label: 'Env', status: 'disabled', verification: 'synthetic-fallback', allowedMethods: ['GET'] };
    const { deps, testCases, draft, request } = setup([ENV]);
    testCases.create(draft());
    const res = preflight(request({ kind: 'all' }), { ...deps, registry: [disabled] });
    expect(res.cases[0]?.reasons.map((r) => r.reason)).toContain('environment-disabled');
    expect(res.eligibleRefs).toEqual([]);
  });

  it('warns on live environments with state-changing cases', () => {
    const live: TargetConfig = { ...ENV, verification: 'verified', allowPrivateNetwork: undefined };
    delete (live as { allowPrivateNetwork?: boolean }).allowPrivateNetwork;
    const { deps, approved, request } = setup([live]);
    approved({ operationId: 'post', name: 'post' });
    const res = preflight(request({ kind: 'all' }), deps);
    expect(res.warnings).toContain('Live environment: state-changing cases stay denied unless an authorization rule allows them');
    expect(res.summary.stateChangingOps).toBe(1);
  });

  it('sends nothing', () => {
    const executor = { execute: vi.fn() };
    const hits = vi.fn();
    const { deps, approved, request } = setup();
    approved();
    const res = preflight(request({ kind: 'all' }), { ...deps, ...{ executor, hits } } as typeof deps);
    expect(res.summary.executable).toBe(1);
    expect(executor.execute).not.toHaveBeenCalled();
    expect(hits).not.toHaveBeenCalled();
  });
});
