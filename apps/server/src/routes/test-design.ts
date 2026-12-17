import {
  BulkGenerateTestsResponseSchema,
  GenerateTestsAnyRequestSchema,
  GenerateTestsResponseSchema,
  type StoredTestCase,
  type TargetConfig,
} from '@studio/contracts';
import { Router } from 'express';
import { AppError } from '../http/errors.js';
import type { CollectionStore } from '../modules/collections/index.js';
import type { TestCaseService } from '../modules/test-cases/index.js';
import { designTests } from '../modules/test-design/index.js';
import { generateForCollection } from '../modules/test-design/bulk.js';
import type { SyntheticPairwiseFixture } from '../modules/test-design/synthetic-fixture.js';

export function createTestDesignRouter(deps: {
  collections: CollectionStore;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
  testCases: TestCaseService;
  isCurrentlyEligible?: (c: StoredTestCase) => boolean;
  /** Milliseconds; the bulk time budget only. */
  clock: () => number;
  now?: () => Date;
}): Router {
  const router = Router();
  router.post('/tests/generate', (req, res) => {
    const parsed = GenerateTestsAnyRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_FAILED',
        'Invalid test generation request',
        parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    // The legacy body stores nothing; only the collection-wide body merges into the repository.
    if (!('operationId' in parsed.data)) {
      const bulk = generateForCollection(parsed.data, {
        collections: deps.collections,
        registry: deps.registry,
        syntheticPairwise: deps.syntheticPairwise,
        testCases: deps.testCases,
        ...(deps.isCurrentlyEligible === undefined ? {} : { isCurrentlyEligible: deps.isCurrentlyEligible }),
        clock: deps.clock,
        ...(deps.now === undefined ? {} : { now: deps.now }),
      });
      res.json(BulkGenerateTestsResponseSchema.parse(bulk));
      return;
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
