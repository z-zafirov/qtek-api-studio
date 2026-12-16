import { readFileSync } from 'node:fs';
import { z } from 'zod';

export const SyntheticPairwiseFixtureSchema = z.object({
  label: z.string().refine((l) => l.includes('FALLBACK'), 'label must contain FALLBACK'),
  'x-fixture': z.object({ kind: z.literal('synthetic-fallback'), verified: z.literal(false) }),
  factors: z.array(z.object({ name: z.string().min(1), values: z.array(z.string()).min(1) })).min(2),
});
export type SyntheticPairwiseFixture = z.infer<typeof SyntheticPairwiseFixtureSchema>;

/** Resolved from this module's location, identical from `src/` and `dist/`. Throws on a missing or invalid file. */
export function loadSyntheticPairwiseFixture(): SyntheticPairwiseFixture {
  const url = new URL('../../../../../fixtures/fallback/pairwise-synthetic.json', import.meta.url);
  return SyntheticPairwiseFixtureSchema.parse(JSON.parse(readFileSync(url, 'utf8')));
}
