import { MAX_TEST_CASE_NAME_LENGTH, type StoredTestCase, type TestCaseDraft } from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import type { ProposalLookup } from '../test-runs/prepare.js';
import type { TestCaseService } from './service.js';

export interface AdoptProposalInput {
  collectionId: string;
  proposalId: string;
  environmentId: string;
}

export interface AdoptProposalDeps {
  proposals: ProposalLookup;
  testCases: TestCaseService;
  collections: Pick<CollectionStore, 'get'>;
}

const NAME_PREFIX = 'AI proposal: ';

function nameOf(rationale: string): string {
  const clause = rationale.split(/[.;\n]/)[0]?.trim() ?? '';
  return `${NAME_PREFIX}${clause === '' ? 'untitled' : clause}`.slice(0, MAX_TEST_CASE_NAME_LENGTH);
}

/**
 * Turns a server-issued AI proposal into a stored case. It never picks a credential and never approves:
 * the case goes through the same validation as a manual one and always waits for review.
 */
export function adoptProposal(input: AdoptProposalInput, deps: AdoptProposalDeps): StoredTestCase {
  const found = deps.proposals(input.proposalId);
  if (found === undefined || found.collectionId !== input.collectionId) {
    throw new AppError(404, 'NOT_FOUND', 'Unknown AI proposal for this collection');
  }
  const collection = deps.collections.get(input.collectionId);
  if (collection === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection not found');

  const proposed = found.testCase;
  const operation = collection.operations.find((o) => o.id === proposed.operationId);
  const { request } = proposed;
  const draft: TestCaseDraft = {
    collectionId: input.collectionId,
    operationId: proposed.operationId,
    category: proposed.category,
    name: nameOf(proposed.rationale),
    request: {
      environmentId: input.environmentId,
      pathParams: request.pathParams,
      queryParams: request.queryParams,
      headers: request.headers,
      ...(request.body === undefined ? {} : { body: request.body }),
    },
    authIntent: operation?.requiresAuth === true ? 'configured' : 'none',
    preconditions: [],
    assertions: proposed.assertions,
  };
  return deps.testCases.create(draft, {
    origin: 'generated',
    generation: {
      kind: 'ai-proposal',
      generatedCaseId: input.proposalId,
      environmentId: input.environmentId,
      categories: [proposed.category],
      generatedAt: new Date().toISOString(),
    },
  });
}
