import type { StoredTestCase, TestCase } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import { createTestCaseRepository, type StoredRecord } from './repository.js';

function record(
  n: number,
  opts: { collectionId?: string; environmentId?: string; generatedCaseId?: string } = {},
): StoredRecord {
  const generated = opts.generatedCaseId !== undefined;
  const base = {
    id: `tcr_${n.toString(16).padStart(16, '0')}`,
    collectionId: opts.collectionId ?? 'col1',
    name: `case ${n}`,
    origin: generated ? 'generated' : 'manual',
    generation: generated
      ? {
          kind: 'designer',
          generatedCaseId: opts.generatedCaseId,
          environmentId: opts.environmentId ?? 'env1',
          categories: [],
          generatedAt: '2026-01-01T00:00:00.000Z',
        }
      : null,
  };
  return { case: base as unknown as Omit<StoredTestCase, 'validation'> };
}

describe('test-case repository', () => {
  it('returns clones (mutation does not leak)', () => {
    const repo = createTestCaseRepository();
    const r = record(1);
    repo.put(r);
    r.case.name = 'mutated input';
    const got = repo.get(r.case.id);
    expect(got?.case.name).toBe('case 1');
    if (got) got.case.name = 'mutated output';
    expect(repo.get(r.case.id)?.case.name).toBe('case 1');
    const listed = repo.listByCollection('col1');
    const first = listed[0];
    if (first) first.case.name = 'x';
    expect(repo.listByCollection('col1')[0]?.case.name).toBe('case 1');
  });

  it('lists in insertion order and counts', () => {
    const repo = createTestCaseRepository();
    repo.put(record(2));
    repo.put(record(1));
    repo.put(record(3, { collectionId: 'col2' }));
    expect(repo.listByCollection('col1').map((r) => r.case.name)).toEqual(['case 2', 'case 1']);
    expect(repo.count()).toBe(3);
  });

  it('enforces total and per-collection caps with TEST_CASE_LIMIT', () => {
    const repo = createTestCaseRepository({ maxTotal: 3, maxPerCollection: 2 });
    repo.put(record(1));
    repo.put(record(2));
    expect(() => repo.put(record(3))).toThrow(AppError);
    try {
      repo.put(record(3));
    } catch (e) {
      expect(e).toMatchObject({ status: 409, code: 'TEST_CASE_LIMIT' });
    }
    repo.put(record(3, { collectionId: 'col2' }));
    expect(() => repo.put(record(4, { collectionId: 'col2' }))).toThrow(/limit/i);
    // updating an existing id does not count against the caps
    const upd = record(1);
    upd.case.name = 'renamed';
    repo.put(upd);
    expect(repo.get(upd.case.id)?.case.name).toBe('renamed');
    expect(repo.count()).toBe(3);
  });

  it('tombstones only generated records', () => {
    const repo = createTestCaseRepository();
    repo.put(record(1));
    repo.put(record(2, { generatedCaseId: 'tc_a' }));
    expect(repo.remove(record(1).case.id)?.case.name).toBe('case 1');
    expect(repo.isTombstoned('col1', 'env1', 'tc_a')).toBe(false);
    expect(repo.remove(record(2).case.id)).toBeDefined();
    expect(repo.isTombstoned('col1', 'env1', 'tc_a')).toBe(true);
    expect(repo.remove(record(2).case.id)).toBeUndefined();
    repo.clearTombstone('col1', 'env1', 'tc_a');
    expect(repo.isTombstoned('col1', 'env1', 'tc_a')).toBe(false);
  });

  it('keys generated records by collection+environment+generatedCaseId', () => {
    const repo = createTestCaseRepository();
    repo.put(record(1, { environmentId: 'env1', generatedCaseId: 'tc_a' }));
    repo.put(record(2, { environmentId: 'env2', generatedCaseId: 'tc_a' }));
    expect(repo.count()).toBe(2);
    expect(repo.findGenerated('col1', 'env1', 'tc_a')?.case.id).toBe(record(1).case.id);
    expect(repo.findGenerated('col1', 'env2', 'tc_a')?.case.id).toBe(record(2).case.id);
    expect(repo.findGenerated('col2', 'env1', 'tc_a')).toBeUndefined();
    repo.remove(record(1).case.id);
    expect(repo.isTombstoned('col1', 'env1', 'tc_a')).toBe(true);
    expect(repo.isTombstoned('col1', 'env2', 'tc_a')).toBe(false);
  });

  it('evicts the oldest tombstone past the bound', () => {
    const repo = createTestCaseRepository({ maxTotal: 2 });
    for (let i = 1; i <= 3; i++) {
      repo.put(record(i, { generatedCaseId: `tc_${i}` }));
      repo.remove(record(i).case.id);
    }
    expect(repo.isTombstoned('col1', 'env1', 'tc_1')).toBe(false);
    expect(repo.isTombstoned('col1', 'env1', 'tc_2')).toBe(true);
    expect(repo.isTombstoned('col1', 'env1', 'tc_3')).toBe(true);
  });

  it('dropCollection removes records and that collection\'s tombstones only', () => {
    const repo = createTestCaseRepository();
    repo.put(record(1, { generatedCaseId: 'tc_a' }));
    repo.put(record(2, { generatedCaseId: 'tc_b' }));
    repo.put(record(3, { collectionId: 'col2', generatedCaseId: 'tc_a' }));
    repo.remove(record(2).case.id);
    repo.remove(record(3).case.id);
    repo.dropCollection('col1');
    expect(repo.listByCollection('col1')).toEqual([]);
    expect(repo.isTombstoned('col1', 'env1', 'tc_b')).toBe(false);
    expect(repo.isTombstoned('col2', 'env1', 'tc_a')).toBe(true);
    expect(repo.count()).toBe(0);
  });

  it('keeps baseline server-side in the record and clones it', () => {
    const repo = createTestCaseRepository();
    const r = record(1);
    r.baseline = { id: 'tc_a' } as unknown as TestCase;
    repo.put(r);
    const got = repo.get(r.case.id);
    expect(got?.baseline).toEqual(r.baseline);
    expect(got?.baseline).not.toBe(r.baseline);
  });
});
