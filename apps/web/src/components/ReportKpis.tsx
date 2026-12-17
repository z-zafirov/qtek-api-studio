import type { RunReport } from '@studio/contracts';
import { KpiCard } from './ui/Card.js';

/** Server report values only; nothing is computed here beyond formatting. */
export function ReportKpis({ report }: { report: RunReport }) {
  const { counts, passRate } = report;
  return (
    <div className="kpi-grid">
      <KpiCard label="Passed" icon="pass" tone="pass" value={counts.passed} />
      <KpiCard label="Failed" icon="fail" tone="fail" value={counts.failed} {...(counts.errors > 0 ? { hint: `${counts.errors} ${counts.errors === 1 ? 'error' : 'errors'}` } : {})} />
      <KpiCard label="Pass rate" icon="chart" tone="accent" value={passRate.value === null ? 'n/a' : `${(passRate.value * 100).toFixed(1)}%`} />
      <KpiCard
        label="Skipped / blocked"
        icon="skip"
        tone="neutral"
        value={counts.skipped}
        {...(counts.blocked === undefined ? {} : { hint: `of which blocked ${counts.blocked}` })}
      />
      <KpiCard label="Duration" icon="clock" tone="neutral" value={`${report.durationMs.toFixed(0)} ms`} />
    </div>
  );
}
