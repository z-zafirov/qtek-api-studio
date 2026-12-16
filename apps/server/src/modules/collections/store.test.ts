import type { ApiCollection } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { createCollectionStore } from './store.js';

const col = (id: string, ops = 1): ApiCollection => ({
  id,
  title: id,
  version: '1',
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass: 'local-file', importedAt: '2026-12-16T00:00:00.000Z' },
  declaredServers: [],
  tags: [],
  globalSecurity: [],
  securitySchemes: [],
  operations: Array.from({ length: ops }, (_, i) => ({
    id: `op${i}`,
    method: 'GET' as const,
    path: `/p${i}`,
    tags: [],
    deprecated: false,
    security: [],
    requiresAuth: false,
    securitySource: 'none',
    authOptional: false,
    parameters: [],
    responses: {},
  })),
});

describe('createCollectionStore', () => {
  it('upserts by id', () => {
    const store = createCollectionStore();
    store.save(col('a', 1));
    store.save(col('a', 2));
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]?.operationCount).toBe(2);
  });
  it('evicts the oldest collection past max', () => {
    const store = createCollectionStore(2);
    for (const id of ['a', 'b', 'c']) store.save(col(id));
    expect(store.list().map((c) => c.id)).toEqual(['b', 'c']);
    expect(store.get('a')).toBeUndefined();
  });
  it('finds operations', () => {
    const store = createCollectionStore();
    store.save(col('a'));
    expect(store.findOperation('a', 'op0')?.operation.path).toBe('/p0');
    expect(store.findOperation('a', 'nope')).toBeUndefined();
    expect(store.findOperation('zz', 'op0')).toBeUndefined();
  });
});
