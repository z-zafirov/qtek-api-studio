import { describe, expect, it } from 'vitest';
import { deselectIds, pruneIds, selectIds, toggleId, triState } from './selection.js';

describe('selection helpers', () => {
  it('triState none/some/all', () => {
    expect(triState(new Set(), ['a', 'b'])).toBe('none');
    expect(triState(new Set(['a']), ['a', 'b'])).toBe('some');
    expect(triState(new Set(['a', 'b', 'z']), ['a', 'b'])).toBe('all');
    expect(triState(new Set(['a']), [])).toBe('none');
  });
  it('selectIds unions without duplicates', () => {
    expect(selectIds(['b', 'a'], ['a', 'c', 'c'])).toEqual(['b', 'a', 'c']);
  });
  it('deselectIds and toggleId', () => {
    expect(deselectIds(['a', 'b', 'c'], ['b'])).toEqual(['a', 'c']);
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b']);
  });
  it('pruneIds counts removed', () => {
    expect(pruneIds(['a', 'x', 'b', 'y'], new Set(['a', 'b']))).toEqual({ kept: ['a', 'b'], pruned: 2 });
  });
});
