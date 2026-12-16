import type { ParameterDefinition } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { baselineValue, readConstraints, satisfies } from './constraints.js';

const param = (extra: Partial<ParameterDefinition>): ParameterDefinition => ({
  name: 'p',
  in: 'query',
  required: false,
  deprecated: false,
  serialization: { style: 'form', explode: true, supported: true },
  ...extra,
});

describe('readConstraints', () => {
  it('unwraps the Charge country anyOf with null', () => {
    const c = readConstraints({ anyOf: [{ type: 'string', minLength: 2, maxLength: 2 }, { type: 'null' }], title: 'Country' }, 'openapi-3.1');
    expect(c).toMatchObject({ type: 'string', nullable: true, minLength: 2, maxLength: 2, unsupported: [] });
  });
  it('reads 3.0 boolean and 3.1 numeric exclusive bounds, and nullable', () => {
    expect(readConstraints({ type: 'number', minimum: 0, exclusiveMinimum: true, maximum: 9, nullable: true }, 'openapi-3.0')).toMatchObject({
      type: 'number',
      nullable: true,
      minimum: { value: 0, exclusive: true },
      maximum: { value: 9, exclusive: false },
    });
    expect(readConstraints({ type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 5 }, 'openapi-3.1')).toMatchObject({
      minimum: { value: 0, exclusive: true },
      maximum: { value: 5, exclusive: true },
    });
    expect(readConstraints({ type: ['integer', 'null'], minimum: 1 }, 'openapi-3.1')).toMatchObject({ type: 'integer', nullable: true });
  });
  it('lists unsupported keywords and ignores annotations', () => {
    const c = readConstraints({ type: 'string', pattern: '^a', format: 'uuid', multipleOf: 2, title: 'T', 'x-a': 1, example: 'a', anyOf: [{ type: 'string' }, { type: 'integer' }] }, 'openapi-3.1');
    expect([...c.unsupported].sort()).toEqual(['anyOf', 'format', 'multipleOf', 'pattern']);
  });
  it('drops null from an enum and flags marker schemas as opaque', () => {
    expect(readConstraints({ type: 'string', enum: ['a', 'b', null] }, 'openapi-3.1').enum).toEqual(['a', 'b']);
    expect(readConstraints({ 'x-studio-circular': true }, 'openapi-3.1').opaque).toBe('circular');
    expect(readConstraints({ 'x-studio-truncated': true }, 'openapi-3.1').opaque).toBe('truncated');
  });
  it('tolerates a missing or non-object schema', () => {
    expect(readConstraints(undefined, 'openapi-3.1')).toEqual({ nullable: false, unsupported: [] });
  });
});

describe('satisfies', () => {
  const c = readConstraints({ type: 'integer', minimum: 1, maximum: 100 }, 'openapi-3.1');
  it('checks inclusive edges', () => {
    expect([0, 1, 100, 101].map((v) => satisfies(v, c))).toEqual([false, true, true, false]);
  });
  it('checks exclusive edges and types', () => {
    const e = readConstraints({ type: 'number', exclusiveMinimum: 0, maximum: 400 }, 'openapi-3.1');
    expect([0, 0.1, 400, 401].map((v) => satisfies(v, e))).toEqual([false, true, true, false]);
    expect(satisfies('abc', c)).toBe(false);
    expect(satisfies('5', c)).toBe(true);
    expect(satisfies(1.5, c)).toBe(false);
  });
  it('checks lengths and enums', () => {
    const s = readConstraints({ type: 'string', minLength: 2, maxLength: 2 }, 'openapi-3.1');
    expect(['a', 'ab', 'abc'].map((v) => satisfies(v, s))).toEqual([false, true, false]);
    expect(satisfies('b', readConstraints({ enum: ['a', 'b'] }, 'openapi-3.1'))).toBe(true);
    expect(satisfies('c', readConstraints({ enum: ['a', 'b'] }, 'openapi-3.1'))).toBe(false);
  });
});

describe('baselineValue', () => {
  it('follows the precedence example > examples > schema.example > schema.examples > default > enum', () => {
    const schema = { type: 'string', example: 'se', examples: ['sx'], default: 'sd', enum: ['e1', 'e2'] };
    expect(baselineValue(param({ example: 'pe', examples: { a: { value: 'px' } }, schema }))).toEqual({ found: true, value: 'pe', source: 'example' });
    expect(baselineValue(param({ examples: { a: { value: 'px' } }, schema }))).toEqual({ found: true, value: 'px', source: 'examples' });
    expect(baselineValue(param({ examples: { a: 'plain' } }))).toMatchObject({ value: 'plain' });
    expect(baselineValue(param({ schema }))).toEqual({ found: true, value: 'se', source: 'schema.example' });
    expect(baselineValue(param({ schema: { examples: ['sx'], default: 'sd' } }))).toEqual({ found: true, value: 'sx', source: 'schema.examples' });
    expect(baselineValue(param({ schema: { default: 'sd', enum: ['e1'] } }))).toEqual({ found: true, value: 'sd', source: 'schema.default' });
    expect(baselineValue(param({ schema: { anyOf: [{ type: 'string', enum: [null, 'e1'] }, { type: 'null' }] } }))).toEqual({ found: true, value: 'e1', source: 'schema.enum' });
  });
  it('finds nothing without a usable value and ignores null', () => {
    expect(baselineValue(param({}))).toEqual({ found: false });
    expect(baselineValue(param({ example: null, schema: { type: 'string', default: null } }))).toEqual({ found: false });
  });
});

describe('readConstraints dialects', () => {
  it('honours nullable in 3.0 only', () => {
    expect(readConstraints({ type: 'string', nullable: true }, 'openapi-3.0')).toMatchObject({ nullable: true, unsupported: [] });
    expect(readConstraints({ type: 'string', nullable: true }, 'openapi-3.1')).toMatchObject({ nullable: false, unsupported: ['nullable'] });
  });
});
