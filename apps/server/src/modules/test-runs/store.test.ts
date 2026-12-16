import type { TestRunDetail } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { createRunStore } from './store.js';

const run = (n: number): TestRunDetail =>
  ({ id: `run_${String(n).padStart(16, '0')}`, results: [], passed: n, failed: 0, errors: 0, skipped: 0 }) as unknown as TestRunDetail;

describe('createRunStore', () => {
  it('returns copies', () => {
    const store = createRunStore();
    const saved = store.save(run(1));
    saved.passed = 99;
    const first = store.get(run(1).id);
    expect(first?.passed).toBe(1);
    if (first !== undefined) first.passed = 77;
    expect(store.get(run(1).id)?.passed).toBe(1);
  });
  it('evicts the oldest beyond max', () => {
    const store = createRunStore(20);
    for (let i = 1; i <= 21; i += 1) store.save(run(i));
    expect(store.get(run(1).id)).toBeUndefined();
    expect(store.get(run(2).id)).toBeDefined();
    expect(store.get(run(21).id)).toBeDefined();
  });
  it('lists newest first, as copies, without evicted runs', () => {
    const store = createRunStore(2);
    expect(store.list()).toEqual([]);
    for (let i = 1; i <= 3; i += 1) store.save(run(i));
    const listed = store.list();
    expect(listed.map((r) => r.id)).toEqual([run(3).id, run(2).id]);
    if (listed[0] !== undefined) listed[0].passed = 99;
    expect(store.get(run(3).id)?.passed).toBe(3);
  });
  it('returns undefined for an unknown id', () => {
    expect(createRunStore().get('run_ffffffffffffffff')).toBeUndefined();
  });
});
