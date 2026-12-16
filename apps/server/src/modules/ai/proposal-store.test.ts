import { AiProposedTestSchema } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { createProposalStore } from './proposal-store.js';

const proposal = (id: string) =>
  AiProposedTestSchema.parse({
    id,
    operationId: 'getItem',
    category: 'positive',
    request: { operationId: 'getItem', environmentId: 'env1', pathParams: { id: '1' }, queryParams: {}, headers: {} },
    assertions: [{ type: 'status', expected: 200 }],
    requiresReview: true,
    rationale: 'MOCK: happy path',
  });

describe('createProposalStore', () => {
  it('evicts the oldest entry first', () => {
    const store = createProposalStore(2);
    for (const id of ['a', 'b', 'c']) store.save('c1', proposal(id));
    expect([store.lookup('a'), store.lookup('b')?.collectionId, store.lookup('c')?.collectionId]).toEqual([undefined, 'c1', 'c1']);
  });
  it('a re-issued proposal becomes the newest, so it is not the next one evicted', () => {
    const store = createProposalStore(2);
    store.save('c1', proposal('a'));
    store.save('c1', proposal('b'));
    store.save('c1', proposal('a'));
    store.save('c1', proposal('c'));
    expect([store.lookup('a')?.collectionId, store.lookup('b')]).toEqual(['c1', undefined]);
  });
});
