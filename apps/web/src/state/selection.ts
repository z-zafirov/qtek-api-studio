export type TriState = 'none' | 'some' | 'all';

export function triState(selected: ReadonlySet<string>, scope: readonly string[]): TriState {
  const count = scope.filter((id) => selected.has(id)).length;
  if (count === 0) return 'none';
  return count === scope.length ? 'all' : 'some';
}

export function selectIds(selected: readonly string[], ids: readonly string[]): string[] {
  return [...new Set([...selected, ...ids])];
}

export function deselectIds(selected: readonly string[], ids: readonly string[]): string[] {
  const drop = new Set(ids);
  return selected.filter((id) => !drop.has(id));
}

export function toggleId(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? deselectIds(selected, [id]) : selectIds(selected, [id]);
}

export function pruneIds(selected: readonly string[], valid: ReadonlySet<string>): { kept: string[]; pruned: number } {
  const kept = selected.filter((id) => valid.has(id));
  return { kept, pruned: selected.length - kept.length };
}
