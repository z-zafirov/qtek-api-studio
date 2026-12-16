import { TestCaseResponseSchema } from '@studio/contracts';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../http/errors.js';
import type { CollectionStore } from '../modules/collections/store.js';
import { adoptProposal } from '../modules/test-cases/adopt-proposal.js';
import type { TestCaseService } from '../modules/test-cases/service.js';
import type { ProposalLookup } from '../modules/test-runs/prepare.js';

const FromProposalRequestSchema = z
  .object({
    collectionId: z.string().min(1).max(128),
    proposalId: z.string().regex(/^ai_[0-9a-f]{16}$/),
    environmentId: z.string().min(1).max(128),
  })
  .strict();

export function createAiProposalsRouter(deps: { proposals: ProposalLookup; testCases: TestCaseService; collections: Pick<CollectionStore, 'get'> }): Router {
  const router = Router();
  router.post('/tests/from-proposal', (req, res) => {
    const parsed = FromProposalRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_FAILED',
        'Invalid proposal adoption request',
        parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    res.status(201).json(TestCaseResponseSchema.parse({ testCase: adoptProposal(parsed.data, deps) }));
  });
  return router;
}
