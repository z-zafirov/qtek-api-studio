import type { SelectionSummary as Summary } from '../state/suite-state.js';

/** Counts come from the backend preflight; this component only formats them. */
export function SelectionSummary({ summary, storage }: { summary: Summary; storage: 'in-memory' | undefined }) {
  const items: [string, number][] = [
    ['Total', summary.total],
    ['Selected', summary.selected],
    ['Executable', summary.executable],
    ['Review required', summary.reviewRequired],
    ['Auth-blocked', summary.authBlocked],
    ['Policy-blocked', summary.policyBlocked],
    ['Unresolved prerequisites', summary.unresolvedPrecondition],
  ];
  const extra: [string, number][] = [
    ['Invalid', summary.invalid],
    ['Stale', summary.stale],
    ['Unknown', summary.unknown],
  ];
  return (
    <section className="selection-summary" aria-label="Selection summary">
      <p>
        {items.map(([label, n], i) => (
          <span key={label}>
            {i > 0 && ' · '}
            {`${label} ${n}`}
          </span>
        ))}
        {extra.filter(([, n]) => n > 0).map(([label, n]) => (
          <span key={label}>{` · ${label} ${n}`}</span>
        ))}
      </p>
      <p className="muted">
        {`Counts cover the ${summary.scope}`}
        {storage === 'in-memory' && ' · Storage: in memory (lost on restart)'}
      </p>
    </section>
  );
}
