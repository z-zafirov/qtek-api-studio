import { ApiCollectionSchema, CollectionListResponseSchema } from '@studio/contracts';
import { Router } from 'express';
import { AppError } from '../http/errors.js';
import type { CollectionStore } from '../modules/collections/store.js';

export function createCollectionsRouter(deps: { collections: CollectionStore }): Router {
  const router = Router();
  router.get('/collections', (_req, res) => {
    res.json(CollectionListResponseSchema.parse({ collections: deps.collections.list() }));
  });
  router.get('/collections/:id', (req, res) => {
    const collection = deps.collections.get(String(req.params['id']));
    if (collection === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection not found');
    res.json(ApiCollectionSchema.parse(collection));
  });
  return router;
}
