import { MAX_STORED_AI_PROPOSALS, type AiProposedTest } from '@studio/contracts';
import type { ProposalLookup } from '../test-runs/prepare.js';

export interface ProposalStore {
  save(collectionId: string, testCase: AiProposedTest): void;
  lookup: ProposalLookup;
}

/** Memory only, FIFO. The id is a server-derived hash, so a re-saved identical proposal is moved to the newest place. */
export function createProposalStore(max = MAX_STORED_AI_PROPOSALS): ProposalStore {
  const entries = new Map<string, { collectionId: string; testCase: AiProposedTest }>();
  return {
    save(collectionId, testCase) {
      entries.delete(testCase.id);
      entries.set(testCase.id, { collectionId, testCase: structuredClone(testCase) });
      while (entries.size > max) {
        const oldest = entries.keys().next();
        if (oldest.done === true) break;
        entries.delete(oldest.value);
      }
    },
    lookup: (id) => {
      const found = entries.get(id);
      return found === undefined ? undefined : { collectionId: found.collectionId, testCase: structuredClone(found.testCase) };
    },
  };
}
