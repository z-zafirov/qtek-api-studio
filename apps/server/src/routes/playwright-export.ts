import { ExportPlaywrightAnyRequestSchema, ExportPlaywrightResponseSchema, type TargetConfig } from '@studio/contracts';
import express, { Router } from 'express';
import { AppError } from '../http/errors.js';
import type { CollectionStore } from '../modules/collections/index.js';
import type { ProposalLookup } from '../modules/test-runs/prepare.js';
import type { ExportAuthDeps, StoredExportSource } from '../modules/playwright-export/index.js';
import { exportPlaywright } from '../modules/playwright-export/index.js';
import type { SyntheticPairwiseFixture } from '../modules/test-design/synthetic-fixture.js';

const MAX_REFS = 20;

export function createPlaywrightExportRouter(deps: {
  collections: CollectionStore;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
  proposals?: ProposalLookup;
  /** Stored cases; without it a stored export is refused. */
  testCases?: StoredExportSource;
  authz?: ExportAuthDeps;
}): Router {
  const router = Router();
  // Schema assertions inflate the body, so the route carries its own 1 MB parser (mounted before the global 100 kb one).
  router.post('/export/playwright', express.json({ limit: '1mb' }), (req, res) => {
    const body: unknown = req.body;
    const refs = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as { refs?: unknown }).refs : undefined;
    if (Array.isArray(refs) && refs.length > MAX_REFS) {
      throw new AppError(400, 'VALIDATION_FAILED', `A stored export takes at most ${MAX_REFS} cases; ${refs.length} were sent`, [
        { path: 'refs', message: `${refs.length} refs sent, at most ${MAX_REFS}` },
      ]);
    }
    const parsed = ExportPlaywrightAnyRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_FAILED',
        'Invalid export request',
        parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    if ('refs' in parsed.data && (deps.testCases === undefined || deps.authz === undefined)) throw new AppError(400, 'VALIDATION_FAILED', 'Stored test cases are not available');
    // Synchronous from the lookup to the response: the collection cannot be evicted in between, and nothing is stored.
    const out = exportPlaywright({
      request: parsed.data,
      collection: deps.collections.get(parsed.data.collectionId),
      registry: deps.registry,
      syntheticPairwise: deps.syntheticPairwise,
      ...(deps.proposals === undefined ? {} : { proposals: deps.proposals }),
      ...(deps.authz === undefined ? {} : { authz: deps.authz }),
      ...(deps.testCases === undefined || !('refs' in parsed.data) ? {} : { stored: { refs: parsed.data.refs, testCases: deps.testCases } }),
    });
    res.status(200).json(ExportPlaywrightResponseSchema.parse(out));
  });
  return router;
}
