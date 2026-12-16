import { describe, expect, it } from 'vitest';
import { InMemoryRepository } from './in-memory-repository.js';

interface Item {
  id: string;
  tags: string[];
}

describe('InMemoryRepository', () => {
  it('supports upsert/get/list/delete/clear in insertion order', () => {
    const repo = new InMemoryRepository<Item>();
    repo.upsert({ id: 'b', tags: [] });
    repo.upsert({ id: 'a', tags: [] });
    repo.upsert({ id: 'b', tags: ['x'] });
    expect(repo.list().map((i) => i.id)).toEqual(['b', 'a']);
    expect(repo.get('b')?.tags).toEqual(['x']);
    expect(repo.get('zzz')).toBeUndefined();
    expect(repo.delete('a')).toBe(true);
    expect(repo.delete('a')).toBe(false);
    repo.clear();
    expect(repo.list()).toEqual([]);
  });
  it('isolates stored state from callers', () => {
    const repo = new InMemoryRepository<Item>();
    const input = { id: 'a', tags: ['t'] };
    repo.upsert(input);
    input.tags.push('mutated');
    repo.get('a')?.tags.push('mutated');
    repo.list()[0]?.tags.push('mutated');
    expect(repo.get('a')?.tags).toEqual(['t']);
  });
});
