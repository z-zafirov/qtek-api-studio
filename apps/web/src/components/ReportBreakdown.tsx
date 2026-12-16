import type { ReportGroupRow, RunReport } from '@studio/contracts';
import { formatRatio, type ReportGroupBy } from '../state/studio-state.js';
import { Tabs } from './ui/Tabs.js';

const GROUPS: { id: ReportGroupBy; label: string }[] = [
  { id: 'none', label: 'No grouping' },
  { id: 'operation', label: 'Operation' },
  { id: 'method', label: 'Method' },
  { id: 'tag', label: 'Tag' },
  { id: 'category', label: 'Category' },
  { id: 'origin', label: 'Origin' },
];

function rowsOf(report: RunReport, groupBy: ReportGroupBy): readonly ReportGroupRow[] {
  switch (groupBy) {
    case 'operation':
      return report.byOperation ?? [];
    case 'method':
      return report.byMethod ?? [];
    case 'tag':
      return report.byTag ?? [];
    case 'category':
      return report.byCategory ?? [];
    case 'origin':
      return report.byOrigin ?? [];
    case 'none':
      return [];
  }
}

export interface ReportBreakdownProps {
  report: RunReport;
  groupBy: ReportGroupBy;
  onGroupByChange: (groupBy: ReportGroupBy) => void;
}

/** Server group rows; the pass rate keeps the run's denominator (passed + failed + errors). */
export function ReportBreakdown({ report, groupBy, onGroupByChange }: ReportBreakdownProps) {
  const rows = rowsOf(report, groupBy);
  const operations = new Map((report.byOperation ?? []).map((o) => [o.key, o]));
  return (
    <>
      <Tabs label="Group results by" idPrefix="group" panelId="group-rows" tabs={GROUPS} active={groupBy} onChange={onGroupByChange} />
      <div id="group-rows">
        {groupBy !== 'none' &&
          (rows.length === 0 ? (
            <p className="muted">No grouped rows for this run.</p>
          ) : (
            <table className="test-table">
              <thead>
                <tr>
                  <th>{GROUPS.find((g) => g.id === groupBy)?.label}</th>
                  <th>Total</th>
                  <th>Passed</th>
                  <th>Failed</th>
                  <th>Errors</th>
                  <th>Skipped</th>
                  <th>Blocked</th>
                  <th>Pass rate</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const op = groupBy === 'operation' ? operations.get(r.key) : undefined;
                  return (
                    <tr key={r.key}>
                      <td>
                        {r.key}
                        {op !== undefined && (
                          <>
                            <br />
                            <small>{`${op.method} ${op.path}${op.tags.length === 0 ? '' : ` · ${op.tags.join(', ')}`} · executed: ${op.executed ? 'yes' : 'no'}`}</small>
                          </>
                        )}
                      </td>
                      <td>{r.total}</td>
                      <td>{r.passed}</td>
                      <td>{r.failed}</td>
                      <td>{r.errors}</td>
                      <td>{r.skipped}</td>
                      <td>{r.blocked}</td>
                      <td>{formatRatio(r.passed, r.passed + r.failed + r.errors, r.passRate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ))}
      </div>
    </>
  );
}
