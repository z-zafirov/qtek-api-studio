import {
  MAX_STORED_TEST_CASES,
  MAX_TEST_CASES_PER_COLLECTION,
  type StoredTestCase,
  type TestCase,
} from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import { InMemoryRepository } from '../../storage/in-memory-repository.js';

export interface StoredRecord {
  case: Omit<StoredTestCase, 'validation'>;
  /** designTests output at adoption; server-only, never sent. */
  baseline?: TestCase;
}

export interface TestCaseRepository {
  get(id: string): StoredRecord | undefined;
  /** Insertion order. */
  listByCollection(collectionId: string): StoredRecord[];
  findGenerated(collectionId: string, environmentId: string, generatedCaseId: string): StoredRecord | undefined;
  /** Throws AppError 409 TEST_CASE_LIMIT when a new id would pass either cap. */
  put(record: StoredRecord): void;
  /** Records a tombstone when the removed record was generated. */
  remove(id: string): StoredRecord | undefined;
  isTombstoned(collectionId: string, environmentId: string, generatedCaseId: string): boolean;
  clearTombstone(collectionId: string, environmentId: string, generatedCaseId: string): void;
  dropCollection(collectionId: string): void;
  count(): number;
}

export interface TestCaseRepositoryLimits {
  maxTotal?: number;
  maxPerCollection?: number;
}

interface Entry {
  id: string;
  record: StoredRecord;
}

function generatedKey(collectionId: string, environmentId: string, generatedCaseId: string): string {
  return JSON.stringify([collectionId, environmentId, generatedCaseId]);
}

export function createTestCaseRepository(limits: TestCaseRepositoryLimits = {}): TestCaseRepository {
  const maxTotal = limits.maxTotal ?? MAX_STORED_TEST_CASES;
  const maxPerCollection = limits.maxPerCollection ?? MAX_TEST_CASES_PER_COLLECTION;
  const entries = new InMemoryRepository<Entry>();
  /** key -> collectionId; Map insertion order gives FIFO eviction. */
  const tombstoneBound = Math.min(maxTotal, MAX_STORED_TEST_CASES);
  const tombstones = new Map<string, string>();

  const all = (): StoredRecord[] => entries.list().map((e) => e.record);
  const keyOf = (r: StoredRecord): string | undefined =>
    r.case.generation === null
      ? undefined
      : generatedKey(r.case.collectionId, r.case.generation.environmentId, r.case.generation.generatedCaseId);

  return {
    get: (id) => entries.get(id)?.record,
    listByCollection: (collectionId) => all().filter((r) => r.case.collectionId === collectionId),
    findGenerated: (collectionId, environmentId, generatedCaseId) => {
      const key = generatedKey(collectionId, environmentId, generatedCaseId);
      return all().find((r) => keyOf(r) === key);
    },
    put: (record) => {
      const id = record.case.id;
      if (entries.get(id) === undefined) {
        const records = all();
        if (records.length >= maxTotal) {
          throw new AppError(409, 'TEST_CASE_LIMIT', `Test-case limit of ${maxTotal} reached`);
        }
        if (records.filter((r) => r.case.collectionId === record.case.collectionId).length >= maxPerCollection) {
          throw new AppError(
            409,
            'TEST_CASE_LIMIT',
            `Collection test-case limit of ${maxPerCollection} reached`,
          );
        }
      }
      entries.upsert({ id, record });
    },
    remove: (id) => {
      const entry = entries.get(id);
      if (entry === undefined) return undefined;
      entries.delete(id);
      const key = keyOf(entry.record);
      if (key !== undefined && entry.record.case.origin === 'generated') {
        tombstones.delete(key);
        tombstones.set(key, entry.record.case.collectionId);
        while (tombstones.size > tombstoneBound) {
          const oldest = tombstones.keys().next();
          if (oldest.done === true) break;
          tombstones.delete(oldest.value);
        }
      }
      return entry.record;
    },
    isTombstoned: (c, e, g) => tombstones.has(generatedKey(c, e, g)),
    clearTombstone: (c, e, g) => {
      tombstones.delete(generatedKey(c, e, g));
    },
    dropCollection: (collectionId) => {
      for (const e of entries.list()) {
        if (e.record.case.collectionId === collectionId) entries.delete(e.id);
      }
      for (const [key, owner] of [...tombstones]) {
        if (owner === collectionId) tombstones.delete(key);
      }
    },
    count: () => entries.list().length,
  };
}
