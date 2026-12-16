import { PAIRWISE_MAX_FACTORS, PAIRWISE_MAX_VALUES } from '@studio/contracts';

export interface Factor {
  name: string;
  values: readonly string[];
}

/**
 * Greedy all-pairs generator. Candidates are the Cartesian product in lexicographic order of value indices; each step
 * takes the first candidate that covers the most still-uncovered pairs, until none remain.
 */
export function generatePairwise(factors: readonly Factor[]): string[][] {
  if (factors.length < 2) throw new Error('Pairwise needs at least 2 factors');
  if (factors.length > PAIRWISE_MAX_FACTORS) throw new Error(`At most ${PAIRWISE_MAX_FACTORS} factors`);
  for (const f of factors) {
    if (f.values.length < 1 || f.values.length > PAIRWISE_MAX_VALUES) throw new Error(`Factor ${f.name} needs 1..${PAIRWISE_MAX_VALUES} values`);
  }
  const sizes = factors.map((f) => f.values.length);
  const product = sizes.reduce<number[][]>((acc, size) => acc.flatMap((prefix) => Array.from({ length: size }, (_, i) => [...prefix, i])), [[]]);

  const pairKey = (i: number, a: number, j: number, b: number): string => `${i}:${a}|${j}:${b}`;
  const pairsOf = (candidate: readonly number[]): string[] => {
    const keys: string[] = [];
    for (let i = 0; i < candidate.length; i++) {
      for (let j = i + 1; j < candidate.length; j++) keys.push(pairKey(i, candidate[i] ?? 0, j, candidate[j] ?? 0));
    }
    return keys;
  };

  const uncovered = new Set<string>(product.flatMap(pairsOf));
  const rows: string[][] = [];
  while (uncovered.size > 0) {
    let best: number[] | undefined;
    let bestGain = 0;
    for (const candidate of product) {
      const gain = pairsOf(candidate).filter((k) => uncovered.has(k)).length;
      if (gain > bestGain) {
        best = candidate;
        bestGain = gain;
      }
    }
    if (best === undefined) break;
    for (const k of pairsOf(best)) uncovered.delete(k);
    rows.push(best.map((valueIndex, factorIndex) => factors[factorIndex]?.values[valueIndex] ?? ''));
  }
  return rows;
}
