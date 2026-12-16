import { describe, expect, it } from 'vitest';
import { UnserializableError, jsonData, lit, safeComment, safeFilename, safeTitle } from './serialize.js';

const evalLiteral = (source: string): unknown => new Function(`return (${source});`)();

describe('lit', () => {
  it('is a JSON string literal that evaluates back to the input', () => {
    const hostile = '"\'`${process.exit(1)}\n\u2028*/</script>';
    expect(evalLiteral(lit(hostile))).toBe(hostile);
    expect(lit(hostile)).not.toContain('\n');
  });
});

describe('jsonData', () => {
  it('round-trips structured data, including a __proto__ key as own data', () => {
    const value = JSON.parse('{"__proto__":{"x":1},"a":[1,"b",null,{"c":true}]}') as unknown;
    const back = evalLiteral(jsonData(value)) as Record<string, unknown>;
    expect(Object.hasOwn(back, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(back)).toBe(Object.prototype);
    expect(JSON.stringify(back)).toBe(JSON.stringify(value));
  });
  it.each([[-0], [undefined], [Number.NaN], [() => 1], [{ a: undefined }], [new Date(0)], [10n]])('refuses a value that does not round-trip: %s', (value) => {
    expect(() => jsonData(value)).toThrow(UnserializableError);
  });
});

describe('jsonData on a cyclic value', () => {
  it('throws UnserializableError, not the TypeError JSON.stringify raises', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(() => jsonData(cyclic)).toThrow(UnserializableError);
  });
});

describe('safe text', () => {
  it('safeTitle replaces control characters and line separators and caps at 200', () => {
    expect(safeTitle('a\nb\u2028c\u2029d\u0000e')).toBe('a b c d e');
    expect(safeTitle('x'.repeat(500))).toHaveLength(200);
  });
  it('safeComment keeps a small alphabet and caps at 120', () => {
    expect(safeComment('a*/ b`${x}\n')).toBe('a_/ b__{x}_');
    expect(safeComment('x'.repeat(500))).toHaveLength(120);
  });
  it('safeFilename yields [a-z0-9-] only and fits the contract', () => {
    const name = safeFilename('Charge_Fallback', 'col_AB/../cdef0123');
    expect(name).toMatch(/^[a-z0-9-]{1,80}\.spec\.ts$/);
    expect(name).toBe('studio-charge-fallback-col-ab-c.spec.ts');
    expect(safeFilename('x'.repeat(200), 'y')).toMatch(/^[a-z0-9-]{1,80}\.spec\.ts$/);
  });
});
