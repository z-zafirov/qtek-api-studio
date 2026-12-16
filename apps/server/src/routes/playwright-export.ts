import { ExportPlaywrightRequestSchema, ExportPlaywrightResponseSchema, type TargetConfig } from '@studio/contracts';
import express, { Router } from 'express';
import { AppError } from '../http/errors.js';
import type { CollectionStore } from '../modules/collections/index.js';
import type { ProposalLookup } from '../modules/test-runs/prepare.js';
import { exportPlaywright } from '../modules/playwright-export/index.js';
import type { SyntheticPairwiseFixture } from '../modules/test-design/synthetic-fixture.js';

export function createPlaywrightExportRouter(deps: {
  collections: CollectionStore;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
  proposals?: ProposalLookup;
}): Router {
  const router = Router();
  // Schema assertions inflate the body, so the route carries its own 1 MB parser (mounted before the global 100 kb one).
  router.post('/export/playwright', express.json({ limit: '1mb' }), (req, res) => {
    const parsed = ExportPlaywrightRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_FAILED',
        'Invalid export request',
        parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    // Synchronous from the lookup to the response: the collection cannot be evicted in between, and nothing is stored.
    const out = exportPlaywright({
      request: parsed.data,
      collection: deps.collections.get(parsed.data.collectionId),
      registry: deps.registry,
      syntheticPairwise: deps.syntheticPairwise,
      ...(deps.proposals === undefined ? {} : { proposals: deps.proposals }),
    });
    res.status(200).json(ExportPlaywrightResponseSchema.parse(out));
  });
  return router;
}
