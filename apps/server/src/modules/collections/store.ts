import type { ApiCollection, ApiOperation, CollectionSummary } from '@studio/contracts';
import { InMemoryRepository } from '../../storage/in-memory-repository.js';

export interface CollectionStore {
  save(collection: ApiCollection): ApiCollection;
  list(): CollectionSummary[];
  get(id: string): ApiCollection | undefined;
  findOperation(collectionId: string, operationId: string): { collection: ApiCollection; operation: ApiOperation } | undefined;
}

/** In-memory collection store. Re-saving an id replaces it in place; the oldest collection is evicted past `max`. */
export function createCollectionStore(max = 20): CollectionStore {
  const repo = new InMemoryRepository<ApiCollection>();
  const order: string[] = [];
  return {
    save(collection) {
      if (!order.includes(collection.id)) order.push(collection.id);
      const saved = repo.upsert(collection);
      while (order.length > max) {
        const oldest = order.shift();
        if (oldest !== undefined) repo.delete(oldest);
      }
      return saved;
    },
    list: () =>
      order.flatMap((id) => {
        const c = repo.get(id);
        if (c === undefined) return [];
        const { id: cid, title, version, openapiVersion, provenance } = c;
        return [{ id: cid, title, version, openapiVersion, operationCount: c.operations.length, provenance }];
      }),
    get: (id) => repo.get(id),
    findOperation(collectionId, operationId) {
      const collection = repo.get(collectionId);
      const operation = collection?.operations.find((o) => o.id === operationId);
      return collection !== undefined && operation !== undefined ? { collection, operation } : undefined;
    },
  };
}
