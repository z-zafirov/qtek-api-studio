import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyPairCoverage } from './pair-coverage.js';
import { generatePairwise, type Factor } from './pairwise.js';
import { loadSyntheticPairwiseFixture } from './synthetic-fixture.js';

const abc: Factor[] = ['A', 'B', 'C'].map((name) => ({ name, values: ['0', '1'] }));

describe('generatePairwise', () => {
  it('synthetic A/B/C yields 4 rows covering 12/12', () => {
    const rows = generatePairwise(loadSyntheticPairwiseFixture().factors);
    expect(rows.map((r) => r.join(''))).toEqual(['000', '011', '101', '110']);
    expect(verifyPairCoverage(abc, rows)).toEqual({ required: 12, covered: 12, missing: [] });
  });
  it('covers a 3x3x2x2 case with fewer rows than the Cartesian product', () => {
    const factors: Factor[] = [
      { name: 'P', values: ['a', 'b', 'c'] },
      { name: 'Q', values: ['d', 'e', 'f'] },
      { name: 'R', values: ['g', 'h'] },
      { name: 'S', values: ['i', 'j'] },
    ];
    const rows = generatePairwise(factors);
    expect(rows.length).toBeLessThan(36);
    const report = verifyPairCoverage(factors, rows);
    expect(report.missing).toEqual([]);
    expect(report.required).toBe(9 + 6 + 6 + 6 + 6 + 4);
  });
  it('is deterministic', () => {
    expect(generatePairwise(abc)).toEqual(generatePairwise(abc));
  });
  it('refuses fewer than 2 factors and factors or values above the caps', () => {
    expect(() => generatePairwise([abc[0] as Factor])).toThrow();
    expect(() => generatePairwise(Array.from({ length: 6 }, (_, i) => ({ name: `F${i}`, values: ['0', '1'] })))).toThrow();
    expect(() => generatePairwise([{ name: 'X', values: ['1', '2', '3', '4', '5', '6'] }, abc[0] as Factor])).toThrow();
    expect(() => generatePairwise([{ name: 'X', values: [] }, abc[0] as Factor])).toThrow();
  });
});

describe('verifyPairCoverage', () => {
  it('reports the 8-row Cartesian product as 12/12', () => {
    const rows = ['000', '001', '010', '011', '100', '101', '110', '111'].map((r) => [...r]);
    expect(verifyPairCoverage(abc, rows)).toEqual({ required: 12, covered: 12, missing: [] });
  });
  it('flags missing pairs when a row is dropped', () => {
    const rows = generatePairwise(abc).slice(0, 3);
    const report = verifyPairCoverage(abc, rows);
    expect(report.required).toBe(12);
    expect(report.covered).toBe(9);
    expect(report.missing).toEqual(['A=1|B=1', 'A=1|C=0', 'B=1|C=0']);
  });
  it('ignores rows with values outside the domain', () => {
    expect(verifyPairCoverage(abc, [['x', 'y', 'z']]).covered).toBe(0);
  });
  it('does not import the generator', () => {
    const source = readFileSync(new URL('./pair-coverage.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*(import|export)[^;]*from\s+['"][^'"]*pairwise/m);
  });
});

describe('loadSyntheticPairwiseFixture', () => {
  it('loads the labelled FALLBACK fixture', () => {
    const fixture = loadSyntheticPairwiseFixture();
    expect(fixture.label).toContain('FALLBACK');
    expect(fixture.factors.map((f) => f.name)).toEqual(['A', 'B', 'C']);
  });
});
