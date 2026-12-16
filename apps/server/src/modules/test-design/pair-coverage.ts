/** Independent verifier: shares no code with the generator and recomputes everything from the rows alone. */
export function verifyPairCoverage(
  factors: readonly { name: string; values: readonly string[] }[],
  rows: readonly (readonly string[])[],
): { required: number; covered: number; missing: string[] } {
  const domains = factors.map((f) => new Set(f.values));
  const seen = new Set<string>();
  for (const row of rows) {
    for (let i = 0; i < factors.length; i++) {
      for (let j = i + 1; j < factors.length; j++) {
        const a = row[i];
        const b = row[j];
        if (a === undefined || b === undefined || !domains[i]?.has(a) || !domains[j]?.has(b)) continue;
        seen.add(`${factors[i]?.name}=${a}|${factors[j]?.name}=${b}`);
      }
    }
  }
  let required = 0;
  const missing: string[] = [];
  for (let i = 0; i < factors.length; i++) {
    for (let j = i + 1; j < factors.length; j++) {
      for (const a of domains[i] ?? []) {
        for (const b of domains[j] ?? []) {
          required += 1;
          const key = `${factors[i]?.name}=${a}|${factors[j]?.name}=${b}`;
          if (!seen.has(key)) missing.push(key);
        }
      }
    }
  }
  return { required, covered: required - missing.length, missing: missing.sort() };
}
