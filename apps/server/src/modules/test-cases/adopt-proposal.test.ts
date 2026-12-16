import type { ApiCollection, ApiOperation, AiProposedTest, TargetConfig } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import { createProposalStore } from '../ai/proposal-store.js';
import { createCollectionStore } from '../collections/store.js';
import { createInMemoryCredentialStore } from '../security/credentials.js';
import { adoptProposal } from './adopt-proposal.js';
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
const operation = (extra: Partial<ApiOperation> = {}): ApiOperation =>
  ({
    id: 'op',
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
const collection = (id: string, op = operation()): ApiCollection =>
  ({
    id,
    name: id,
    openapiVersion: '3.1.0',
    provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
    securitySchemes: [],
    operations: [op],
  }) as unknown as ApiCollection;

const proposal = (over: Partial<AiProposedTest> = {}): AiProposedTest => ({
  id: 'ai_0123456789abcdef',
  operationId: 'op',
  category: 'negative',
  request: { operationId: 'op', environmentId: 'env1', pathParams: {}, queryParams: {}, headers: {}, credentialRef: 'sneaky' },
  assertions: [{ type: 'status', expected: 400 }],
  requiresReview: true,
  rationale: 'MOCK: sends a bad id, then checks the error. More detail follows.',
  ...over,
});

function setup(op = operation()) {
  const collections = createCollectionStore(5);
  collections.save(collection('col', op));
  collections.save(collection('other', op));
  const testCases = createTestCaseService({
    repository: createTestCaseRepository(),
    collections,
    registry: [env],
    credentialStore: createInMemoryCredentialStore(),
    now: () => new Date('2026-12-16T10:00:00.000Z'),
  });
  const proposals = createProposalStore();
  return { collections, testCases, proposals, deps: { proposals: proposals.lookup, testCases, collections } };
}
const input = { collectionId: 'col', proposalId: 'ai_0123456789abcdef', environmentId: 'env1' };

describe('adoptProposal', () => {
  it('adopted proposal is review-required, ai-proposal source, no credentialRef', () => {
    const { proposals, deps } = setup();
    proposals.save('col', proposal());
    const stored = adoptProposal(input, deps);
    expect(stored.reviewStatus).toBe('review-required');
    expect(stored.origin).toBe('generated');
    expect(stored.generation).toMatchObject({ kind: 'ai-proposal', generatedCaseId: 'ai_0123456789abcdef', environmentId: 'env1', categories: ['negative'] });
    expect(stored.request.credentialRef).toBeUndefined();
    expect(stored.name).toBe('AI proposal: MOCK: sends a bad id, then checks the error');
    expect(stored.authIntent).toBe('none');
    expect(stored.preconditions).toEqual([]);
  });

  it('uses configured auth intent when the operation requires auth, and cuts the name to 120', () => {
    const { proposals, deps } = setup(operation({ requiresAuth: true }));
    proposals.save('col', proposal({ rationale: 'x'.repeat(300) }));
    const stored = adoptProposal(input, deps);
    expect(stored.authIntent).toBe('configured');
    expect(stored.name).toHaveLength(120);
  });

  it('unsafe proposal content refused by the same validation', () => {
    const { proposals, deps, testCases } = setup();
    const secretKey = ['pass', 'word'].join('');
    proposals.save('col', proposal({ request: { operationId: 'op', environmentId: 'env1', pathParams: {}, queryParams: {}, headers: {}, body: { [secretKey]: 'pw12345678' } } }));
    expect(() => adoptProposal(input, deps)).toThrow(expect.objectContaining({ status: 400 }));
    expect(testCases.list({ collectionId: 'col' }).testCases).toHaveLength(0);
  });

  it('other-collection proposal 404', () => {
    const { proposals, deps } = setup();
    proposals.save('other', proposal());
    let caught: unknown;
    try {
      adoptProposal(input, deps);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect(caught).toMatchObject({ status: 404, message: 'Unknown AI proposal for this collection' });
    expect(() => adoptProposal({ ...input, proposalId: 'ai_ffffffffffffffff' }, deps)).toThrow(expect.objectContaining({ status: 404 }));
  });
});
