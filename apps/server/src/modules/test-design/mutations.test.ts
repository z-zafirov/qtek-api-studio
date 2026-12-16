import { describe, expect, it } from 'vitest';
import { readConstraints } from './constraints.js';
import { boundaryMutations, negativeMutations, type MutationTarget } from './mutations.js';

const query = (name: string, required = false): MutationTarget => ({ location: 'query', name, required });
const read = (schema: unknown) => readConstraints(schema, 'openapi-3.1');
const view = (ms: { key: string; value: unknown; valid: boolean }[]) => ms.map((m) => [m.value, m.valid]);

describe('negativeMutations', () => {
  it('orders missing, type, enum, length, then numeric violations', () => {
    const ms = negativeMutations(query('n', true), read({ type: 'integer', minimum: 1, maximum: 100 }));
    expect(view(ms)).toEqual([
      [undefined, false],
      ['abc', false],
      [0, false],
      [101, false],
    ]);
    expect(ms.every((m) => !m.valid)).toBe(true);
  });
  it('skips missing for path parameters and optional ones, and type for strings', () => {
    expect(negativeMutations({ location: 'path', name: 'id', required: true }, read({ type: 'string' }))).toEqual([]);
    expect(negativeMutations(query('s'), read({ type: 'string' }))).toEqual([]);
  });
  it('generates length violations only where they are possible', () => {
    expect(view(negativeMutations(query('c'), read({ type: 'string', minLength: 2, maxLength: 2 })))).toEqual([
      ['a', false],
      ['aaa', false],
    ]);
    expect(view(negativeMutations(query('c'), read({ type: 'string', minLength: 0, maxLength: 3 })))).toEqual([['aaaa', false]]);
  });
  it('builds an enum violation that respects the length bounds and avoids collisions', () => {
    expect(view(negativeMutations(query('e'), read({ type: 'string', enum: ['a', 'b'] })))).toEqual([['z', false]]);
    expect(view(negativeMutations(query('e'), read({ type: 'string', enum: ['z', 'zz'] })))).toEqual([['y', false]]);
    expect(negativeMutations(query('e'), read({ type: 'string', enum: ['ab'], maxLength: 0 }))).toEqual([]);
  });
  it('uses the bound itself for exclusive bounds', () => {
    expect(view(negativeMutations(query('w'), read({ type: 'number', exclusiveMinimum: 0, maximum: 400 })))).toEqual([
      ['abc', false],
      [0, false],
      [401, false],
    ]);
  });
  it('gives stable unique keys', () => {
    const ms = negativeMutations(query('n', true), read({ type: 'integer', minimum: 1, maximum: 100 }));
    expect(new Set(ms.map((m) => m.key)).size).toBe(ms.length);
    expect(ms[0]?.key).toBe('query.n:missing');
  });
});

describe('boundaryMutations', () => {
  it('covers Charge page_size and de-duplicates country lengths', () => {
    expect(view(boundaryMutations(query('page_size'), read({ type: 'integer', minimum: 1, maximum: 100 })))).toEqual([
      [0, false],
      [1, true],
      [100, true],
      [101, false],
    ]);
    expect(view(boundaryMutations(query('country'), read({ anyOf: [{ type: 'string', minLength: 2, maxLength: 2 }, { type: 'null' }] })))).toEqual([
      ['a', false],
      ['aa', true],
      ['aaa', false],
    ]);
  });
  it('steps inside an exclusive integer bound but not a number bound', () => {
    expect(view(boundaryMutations(query('i'), read({ type: 'integer', exclusiveMinimum: 0, maximum: 5 })))).toEqual([
      [0, false],
      [1, true],
      [5, true],
      [6, false],
    ]);
    expect(view(boundaryMutations(query('w'), read({ type: 'number', exclusiveMinimum: 0, maximum: 400 })))).toEqual([
      [0, false],
      [400, true],
      [401, false],
    ]);
  });
  it('omits min-1 when minLength is 0 and yields nothing without bounds', () => {
    expect(view(boundaryMutations(query('c'), read({ type: 'string', minLength: 0, maxLength: 2 })))).toEqual([
      ['', true],
      ['aa', true],
      ['aaa', false],
    ]);
    expect(boundaryMutations(query('s'), read({ type: 'string' }))).toEqual([]);
    expect(boundaryMutations(query('e'), read({ type: 'string', enum: ['a'], maxLength: 3 }))).toEqual([]);
  });
});
