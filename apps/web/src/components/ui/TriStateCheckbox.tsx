export type TriState = 'none' | 'some' | 'all';

export function applyIndeterminate(el: { indeterminate: boolean } | null, state: TriState): void {
  if (el !== null) el.indeterminate = state === 'some';
}

export function TriStateCheckbox({ state, label, onChange, disabled }: { state: TriState; label: string; onChange: (next: 'all' | 'none') => void; disabled?: boolean }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={state === 'all'}
      data-state={state}
      disabled={disabled}
      ref={(el) => applyIndeterminate(el, state)}
      onChange={() => onChange(state === 'all' ? 'none' : 'all')}
    />
  );
}
