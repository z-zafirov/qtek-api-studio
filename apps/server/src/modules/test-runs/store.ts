import { MAX_STORED_RUNS, type TestRunDetail } from '@studio/contracts';
import { InMemoryRepository } from '../../storage/in-memory-repository.js';

export interface RunStore {
  save(run: TestRunDetail): TestRunDetail;
  get(id: string): TestRunDetail | undefined;
  /** Newest first, as copies. */
  list(): TestRunDetail[];
}

/** In-memory run store. Copies in and out; the oldest run is evicted past `max`. */
export function createRunStore(max = MAX_STORED_RUNS): RunStore {
  const repo = new InMemoryRepository<TestRunDetail>();
  const order: string[] = [];
  return {
    save(run) {
      if (!order.includes(run.id)) order.push(run.id);
      const saved = repo.upsert(run);
      while (order.length > max) {
        const oldest = order.shift();
        if (oldest !== undefined) repo.delete(oldest);
      }
      return saved;
    },
    get: (id) => repo.get(id),
    list: () =>
      [...order].reverse().flatMap((id) => {
        const run = repo.get(id);
        return run === undefined ? [] : [run];
      }),
  };
}
