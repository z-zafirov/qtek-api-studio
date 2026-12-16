import { GenerateTestsRequestSchema, GenerateTestsResponseSchema, type TargetConfig } from '@studio/contracts';
import { Router } from 'express';
import { AppError } from '../http/errors.js';
import type { CollectionStore } from '../modules/collections/index.js';
import { designTests } from '../modules/test-design/index.js';
import type { SyntheticPairwiseFixture } from '../modules/test-design/synthetic-fixture.js';

export function createTestDesignRouter(deps: {
  collections: CollectionStore;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
}): Router {
  const router = Router();
  router.post('/tests/generate', (req, res) => {
    const parsed = GenerateTestsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_FAILED',
        'Invalid test generation request',
        parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    const found = deps.collections.findOperation(parsed.data.collectionId, parsed.data.operationId);
    if (found === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection or operation not found');
    const environment = deps.registry.find((t) => t.id === parsed.data.environmentId);
    if (environment === undefined) throw new AppError(400, 'UNKNOWN_ENVIRONMENT', 'Unknown environment');
    const out = designTests({
      collection: found.collection,
      operation: found.operation,
      categories: parsed.data.categories,
      environment,
      syntheticPairwise: deps.syntheticPairwise,
    });
    res.json(GenerateTestsResponseSchema.parse(out));
  });
  return router;
}
