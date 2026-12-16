export function ProgressBar({ value, label }: { value: number | null; label: string }) {
  const percent = value === null ? undefined : Math.round(value * 1000) / 10;
  return (
    <div
      className="meter"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(percent === undefined ? { 'aria-valuetext': 'n/a' } : { 'aria-valuenow': percent })}
    >
      <div className="meter-fill" style={{ width: `${percent ?? 0}%` }} />
    </div>
  );
}

export interface Segment {
  key: string;
  label: string;
  count: number;
  tone: 'pass' | 'fail' | 'error' | 'skip';
}

export function StackedBar({ segments }: { segments: readonly Segment[] }) {
  const total = segments.reduce((sum, s) => sum + s.count, 0);
  if (total === 0) return null;
  return (
    <div className="stacked">
      <div className="stacked-bar" aria-hidden="true">
        {segments.map((s) => (
          <div key={s.key} className={`stacked-${s.tone}`} style={{ width: `${(s.count / total) * 100}%` }} />
        ))}
      </div>
      <ul className="stacked-legend">
        {segments.map((s) => (
          <li key={s.key}>
            <span className={`stacked-key stacked-${s.tone}`} aria-hidden="true" />
            {`${s.label} ${s.count}`}
          </li>
        ))}
      </ul>
    </div>
  );
}
