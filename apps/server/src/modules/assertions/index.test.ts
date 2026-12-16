import type { Assertion, ExecutionResult } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { resolvePointer } from './json-pointer.js';
import { runAssertions, type AssertionOutcome } from './index.js';

const resolved = { method: 'GET', pathTemplate: '/x', url: 'http://127.0.0.1/x', environmentId: 'e', pathParams: {}, queryParams: {}, headers: {} } as const;
const response = (statusCode: number, body: Extract<ExecutionResult, { outcome: 'response' }>['body']): ExecutionResult => ({
  outcome: 'response',
  request: resolved,
  statusCode,
  statusText: 'OK',
  durationMs: 1,
  contentType: 'application/json',
  safeHeaders: {},
  body,
});
const json = (value: unknown, statusCode = 200) => response(statusCode, { kind: 'json', value });
const run = (result: ExecutionResult, a: Assertion): AssertionOutcome => {
  const [outcome] = runAssertions(result, [a]);
  if (outcome === undefined) throw new Error('no outcome');
  return outcome;
};

describe('resolvePointer', () => {
  const doc = { a: { 'b/c': [10, { 'd~e': 1 }] }, '': 'empty-key' };
  it('resolves the root, nested keys, array indexes and escapes', () => {
    expect(resolvePointer(doc, '')).toEqual({ found: true, value: doc });
    expect(resolvePointer(doc, '/a/b~1c/1/d~0e')).toEqual({ found: true, value: 1 });
    expect(resolvePointer(doc, '/')).toEqual({ found: true, value: 'empty-key' });
  });
  it('distinguishes missing from invalid and ignores inherited properties', () => {
    expect(resolvePointer(doc, '/a/nope')).toEqual({ found: false, reason: 'missing' });
    expect(resolvePointer(doc, '/a/b~1c/5')).toEqual({ found: false, reason: 'missing' });
    expect(resolvePointer(doc, '/a/b~1c/01')).toEqual({ found: false, reason: 'missing' });
    expect(resolvePointer(doc, '/toString')).toEqual({ found: false, reason: 'missing' });
    expect(resolvePointer(doc, 'a')).toEqual({ found: false, reason: 'invalid-pointer' });
    expect(resolvePointer(doc, '/a~2')).toEqual({ found: false, reason: 'invalid-pointer' });
  });
});

describe('runAssertions', () => {
  it('evaluates status', () => {
    expect(run(json({}, 422), { type: 'status', expected: 422 })).toMatchObject({ type: 'status', passed: true });
    const failed = run(json({}, 200), { type: 'status', expected: 422 });
    expect(failed.passed).toBe(false);
    expect(failed.message).toContain('422');
    expect(failed.message).toContain('200');
  });
  it('evaluates json-exists', () => {
    const result = json({ items: [{ id: 1 }] });
    expect(run(result, { type: 'json-exists', path: '/items/0/id' }).passed).toBe(true);
    expect(run(result, { type: 'json-exists', path: '/items/1' }).passed).toBe(false);
    expect(run(result, { type: 'json-exists', path: 'items' })).toMatchObject({ passed: false, message: expect.stringContaining('invalid') });
  });
  it('evaluates json-equals with deep equality', () => {
    const result = json({ a: { b: [1, 2] } });
    expect(run(result, { type: 'json-equals', path: '/a', expected: { b: [1, 2] } }).passed).toBe(true);
    expect(run(result, { type: 'json-equals', path: '/a', expected: { b: [1, 3] } }).passed).toBe(false);
    expect(run(result, { type: 'json-equals', path: '/zzz', expected: 1 }).passed).toBe(false);
  });
  it('requires a JSON body for json and schema assertions', () => {
    const text = response(200, { kind: 'text', value: '{}' });
    for (const a of [
      { type: 'json-exists', path: '' },
      { type: 'json-equals', path: '', expected: 1 },
      { type: 'schema', schema: { type: 'object' }, dialect: 'openapi-3.1' },
    ] as const) {
      expect(run(text, a)).toMatchObject({ passed: false, message: 'Response body is not JSON (text)' });
    }
  });
  it('validates schemas under both dialects', () => {
    const nullable30: Assertion = { type: 'schema', schema: { type: 'string', nullable: true }, dialect: 'openapi-3.0' };
    const nullable31: Assertion = { type: 'schema', schema: { type: ['string', 'null'] }, dialect: 'openapi-3.1' };
    expect(run(json(null), nullable30).passed).toBe(true);
    expect(run(json(null), nullable31).passed).toBe(true);
    expect(run(json(1), nullable30).passed).toBe(false);
    expect(run(json(1), nullable31).passed).toBe(false);
  });
  it('fails a schema assertion with no dialect and never passes an unassertable schema', () => {
    expect(run(json({}), { type: 'schema', schema: { type: 'object' } })).toMatchObject({ passed: false, message: 'schema assertion has no dialect' });
    const dialect = 'openapi-3.1' as const;
    expect(run(json({}), { type: 'schema', schema: {}, dialect }).message).toBe('Schema not assertable (empty)');
    expect(run(json({}), { type: 'schema', schema: { 'x-studio-circular': true }, dialect }).message).toBe('Schema not assertable (circular)');
    expect(run(json({}), { type: 'schema', schema: { items: { 'x-studio-truncated': true } }, dialect }).message).toBe('Schema not assertable (truncated)');
  });
  it('never throws on a malformed schema', () => {
    for (const schema of [{ type: 'strnig' }, 'text', null, 42, { properties: 5 }]) {
      expect(() => runAssertions(json({}), [{ type: 'schema', schema, dialect: 'openapi-3.0' }])).not.toThrow();
      expect(run(json({}), { type: 'schema', schema, dialect: 'openapi-3.0' }).passed).toBe(false);
    }
  });
  it('fails every assertion on a transport error and names the code', () => {
    const result: ExecutionResult = { outcome: 'transport-error', request: resolved, durationMs: 1, error: { code: 'TIMEOUT', message: 'slow' } };
    const out = runAssertions(result, [
      { type: 'status', expected: 200 },
      { type: 'json-exists', path: '' },
    ]);
    expect(out.map((o) => o.passed)).toEqual([false, false]);
    for (const o of out) expect(o.message).toBe('No response: transport error TIMEOUT');
  });
  it('keeps input order and never echoes response values', () => {
    const canary = ['sec', 'ret', '-canary'].join('');
    const result = json({ name: canary, n: canary });
    const out = runAssertions(result, [
      { type: 'json-equals', path: '/name', expected: 'x' },
      { type: 'schema', schema: { type: 'object', properties: { n: { type: 'integer' } } }, dialect: 'openapi-3.0' },
      { type: 'json-exists', path: '/missing' },
      { type: 'status', expected: 500 },
    ]);
    expect(out.map((o) => o.type)).toEqual(['json-equals', 'schema', 'json-exists', 'status']);
    expect(out.every((o) => !o.passed)).toBe(true);
    for (const o of out) expect(o.message).not.toContain(canary);
  });
});
