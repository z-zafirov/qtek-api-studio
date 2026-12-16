import { describe, expect, it } from 'vitest';
import { REDACTED, REDACTED_KEY_NAMES, redactJson, redactText } from './redact.js';

const secret = ['s3', 'cr', 'et-value-', '42'].join('');

describe('redact', () => {
  it('masks sensitive keys case-insensitively, including nested arrays', () => {
    const out = redactJson({ Token: 'a', nested: [{ PASSWORD: 'b', ok: 1 }], 'Set-Cookie': 'c' }, []);
    expect(out).toEqual({ Token: REDACTED, nested: [{ PASSWORD: REDACTED, ok: 1 }], 'Set-Cookie': REDACTED });
  });
  it('removes secret values from strings in text and JSON', () => {
    expect(redactText(`a ${secret} b ${secret}`, [secret])).toBe('a [REDACTED] b [REDACTED]');
    expect(redactJson({ echo: [`x${secret}`] }, [secret])).toEqual({ echo: ['x[REDACTED]'] });
  });
  it('redacts secrets inside object keys and keeps __proto__ keys', () => {
    const out = redactJson(JSON.parse(`{"Bearer ${secret}": 1, "__proto__": 2}`), [secret]) as Record<string, unknown>;
    expect(Object.keys(out)).toEqual(['Bearer [REDACTED]', '__proto__']);
    expect(Object.getOwnPropertyDescriptor(out, '__proto__')?.value).toBe(2);
  });
  it('masks extra key names case-insensitively without changing the defaults', () => {
    expect(redactJson({ SessionKey: 'a', nested: [{ sessionkey: 'b' }], token: 'c' }, [], ['sessionKey'])).toEqual({
      SessionKey: REDACTED,
      nested: [{ sessionkey: REDACTED }],
      token: REDACTED,
    });
    expect(redactJson({ SessionKey: 'a' }, [])).toEqual({ SessionKey: 'a' });
  });
  it('ignores empty secrets', () => {
    expect(redactText('abc', [''])).toBe('abc');
  });
});

describe('REDACTED_KEY_NAMES', () => {
  it('lists the masked key names, all lower case', () => {
    expect(REDACTED_KEY_NAMES).toContain('token');
    expect(REDACTED_KEY_NAMES.every((k) => k === k.toLowerCase())).toBe(true);
    for (const key of REDACTED_KEY_NAMES) expect(redactJson({ [key]: 'x' }, [])).toEqual({ [key]: REDACTED });
  });
});
