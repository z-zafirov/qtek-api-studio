import { describe, expect, it } from 'vitest';
import { MAX_TOOL_TEXT_BYTES, ResultTooLargeError, UNTRUSTED_NOTICE, constraintsOf, contextText, toolError, toolResult } from './sanitize.js';

describe('contextText', () => {
  it('strips control characters, truncates, and keeps markup as data', () => {
    const out = contextText(`a\u0000b\u001b[31m\u0085<script>alert(1)</script>${'x'.repeat(300)}`, 200);
    expect(out).toHaveLength(200);
    expect(out.startsWith('ab[31m<script>alert(1)</script>')).toBe(true);
    expect(out).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/); // eslint-disable-line no-control-regex
  });
});

describe('constraintsOf', () => {
  it('keeps allowlisted keywords and drops the rest', () => {
    expect(
      constraintsOf({ type: 'string', enum: ['ac', 7, true, { nested: 'x' }], pattern: '^a$', format: 'slug', default: 'x', example: 'x', 'x-note': 'x', minLength: 1 }),
    ).toEqual({ type: 'string', enum: ['ac', 7, true], pattern: '^a$', format: 'slug', minLength: 1 });
  });
  it('drops a keyword whose type does not match', () => {
    expect(constraintsOf({ type: 5, minimum: '1', maxLength: 'x', enum: 'ac' })).toEqual({});
    expect(constraintsOf(null)).toEqual({});
  });
});

describe('toolResult / toolError', () => {
  it('starts with the untrusted-data notice and carries the value', () => {
    const out = toolResult({ a: 1 });
    expect(out.content[0].text).toBe(`${UNTRUSTED_NOTICE}\n{"a":1}`);
    expect(out.structuredContent).toEqual({ a: 1 });
  });
  it('refuses a result above the byte cap, counted in UTF-8 bytes', () => {
    expect(() => toolResult({ a: 'é'.repeat(MAX_TOOL_TEXT_BYTES / 2) })).toThrow(ResultTooLargeError);
  });
  it('strips control characters from an error message', () => {
    const out = toolError('X', 'bad\u0000\u001b\nnews');
    expect(out.isError).toBe(true);
    expect(out.content[0]?.text).toBe(`${UNTRUSTED_NOTICE}\nStudio error X: badnews`);
  });
});
