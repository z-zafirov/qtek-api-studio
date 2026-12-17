import type { TestRunDetail, TestRunResult } from '@studio/contracts';
import { filterResults, formatRatio, type ReportGroupBy, type ResultFilter, type RunState } from '../state/studio-state.js';
import { CoverageCard } from './CoverageCard.js';
import { DesignCoverageCard } from './DesignCoverageCard.js';
import { ReportBreakdown } from './ReportBreakdown.js';
import { ReportKpis } from './ReportKpis.js';
import { StackedBar } from './ui/Meter.js';
import { StatusBadge } from './ui/StatusBadge.js';
import { Tabs } from './ui/Tabs.js';
import { VerdictIcon } from './VerdictIcon.js';

const DEMO_LABEL = 'Intentional demonstration failure — not a confirmed QACraft Charge defect';

const ms = (value: number): string => `${value.toFixed(1)} ms`;

function reason(r: TestRunResult): string {
  const code = r.errorCode ?? r.skipReason;
  if (code === undefined) return '';
  return r.message === undefined ? code : `${code}: ${r.message}`;
}

function Counts({ run }: { run: TestRunDetail }) {
  const { report } = run;
  return (
    <table className="test-table">
      <tbody>
        <tr>
          <th>Passed</th>
          <td>{report.counts.passed}</td>
        </tr>
        <tr>
          <th>Failed</th>
          <td>{report.counts.failed}</td>
        </tr>
        <tr>
          <th>Errors</th>
          <td>{report.counts.errors}</td>
        </tr>
        <tr>
          <th>Skipped</th>
          <td>{report.counts.skipped}</td>
        </tr>
        <tr>
          <th>Pass rate (skipped excluded)</th>
          <td>{formatRatio(report.passRate.numerator, report.passRate.denominator, report.passRate.value)}</td>
        </tr>
        <tr>
          <th>Failed tests</th>
          <td>{report.failedTests}</td>
        </tr>
        <tr>
          <th>Failed assertions</th>
          <td>{report.failedAssertions}</td>
        </tr>
        <tr>
          <th>Duration (measured)</th>
          <td>{ms(report.durationMs)}</td>
        </tr>
        <tr>
          <th>Operation coverage</th>
          <td>
            {formatRatio(report.operationCoverage.executed, report.operationCoverage.imported, report.operationCoverage.value)}
            <br />
            <small>{report.operationCoverage.scopeLabel}</small>
          </td>
        </tr>
        {report.intentionalFailures > 0 && (
          <tr>
            <th>Intentional failures (demo)</th>
            <td>{report.intentionalFailures}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

function Cases({ results }: { results: readonly TestRunResult[] }) {
  return (
    <table className="test-table">
      <thead>
        <tr>
          <th>Case</th>
          <th>Category</th>
          <th>Operation</th>
          <th>Verdict</th>
          <th>Status</th>
          <th>Duration</th>
          <th>Assertions</th>
          <th>Reason</th>
        </tr>
      </thead>
      <tbody>
        {results.map((r) => (
          <tr key={r.testCaseId}>
            <td>
              {r.name === undefined ? r.testCaseId : `${r.name} (${r.testCaseId})`}
              {r.origin !== undefined && (
                <>
                  {' '}
                  <StatusBadge tone="neutral">{r.origin}</StatusBadge>
                </>
              )}
              {r.caseRef !== undefined && <small>{` rev ${r.caseRef.revision}`}</small>}
              {r.intentionalFailure && (
                <>
                  {' '}
                  <span className="badge demo">{DEMO_LABEL}</span>
                </>
              )}
            </td>
            <td>{r.category}</td>
            <td>
              {r.method} {r.path}
            </td>
            <td>
              <VerdictIcon verdict={r.verdict} /> <span className={`verdict ${r.verdict}`}>{r.verdict}</span>
            </td>
            <td>{r.statusCode === undefined ? '—' : `HTTP ${r.statusCode}`}</td>
            <td>{ms(r.durationMs)}</td>
            <td>
              {r.assertionResults.length === 0 ? (
                '—'
              ) : (
                <details open={r.verdict === 'failed' || r.verdict === 'error'}>
                  <summary>{`${r.assertionResults.length} assertions`}</summary>
                  <ul>
                    {r.assertionResults.map((a, index) => (
                      <li key={`${a.type}:${index}`}>
                        {a.passed ? '✓' : '✗'} {a.message ?? a.type}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </td>
            <td>
              {r.skipReason === 'blocked' && <StatusBadge tone="blocked">blocked</StatusBadge>}
              {reason(r)}
              {r.blockReasons !== undefined && r.blockReasons.length > 0 && (
                <ul>
                  {r.blockReasons.map((b) => (
                    <li key={`${b.reason}:${b.message}`}>{b.message}</li>
                  ))}
                </ul>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface RunSummaryPanelProps {
  run: RunState;
  resultFilter: ResultFilter;
  onResultFilterChange: (filter: ResultFilter) => void;
  groupBy: ReportGroupBy;
  onGroupByChange: (groupBy: ReportGroupBy) => void;
}

const FILTERS: { id: ResultFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'passed', label: 'Passed' },
  { id: 'failed', label: 'Failed' },
  { id: 'error', label: 'Error' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'blocked', label: 'Blocked' },
];

function Report({ run, resultFilter, onResultFilterChange, groupBy, onGroupByChange }: { run: TestRunDetail } & Omit<RunSummaryPanelProps, 'run'>) {
  const { report } = run;
  const { counts } = report;
  const rows = filterResults(run.results, resultFilter);
  return (
    <>
      <p>
        <span className={report.dataSource.kind === 'fallback' ? 'badge offline' : 'badge live'}>{report.dataSource.label}</span>
      </p>
      {run.status === 'timed-out' && (
        <div className="error" role="alert">
          Run timed out after {run.limits.runTimeoutMs} ms: unfinished cases are shown as error or skipped.
        </div>
      )}
      <ReportKpis report={report} />
      <StackedBar
        segments={[
          { key: 'passed', label: 'Passed', count: counts.passed, tone: 'pass' },
          { key: 'failed', label: 'Failed', count: counts.failed, tone: 'fail' },
          { key: 'errors', label: 'Errors', count: counts.errors, tone: 'error' },
          { key: 'skipped', label: 'Skipped', count: counts.skipped, tone: 'skip' },
        ]}
      />
      {report.selection !== undefined && <p>{`Requested ${report.selection.requestedCases} cases · ${report.selection.selectedOperations} operations selected`}</p>}
      <CoverageCard coverage={report.operationCoverage} />
      <p className="muted">Generation never counts as execution coverage</p>
      {report.design !== undefined && <DesignCoverageCard design={report.design} />}
      {report.blockReasons !== undefined && report.blockReasons.length > 0 && (
        <table className="test-table">
          <thead>
            <tr>
              <th>Block reason</th>
              <th>Cases</th>
            </tr>
          </thead>
          <tbody>
            {report.blockReasons.map((b) => (
              <tr key={b.reason}>
                <td>{b.reason}</td>
                <td>{b.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ReportBreakdown report={report} groupBy={groupBy} onGroupByChange={onGroupByChange} />
      <details className="metrics-detail" open>
        <summary>All metrics</summary>
        <Counts run={run} />
      </details>
      <Tabs
        label="Filter results"
        idPrefix="results"
        panelId="results-list"
        tabs={FILTERS.map((f) => ({ ...f, count: filterResults(run.results, f.id).length }))}
        active={resultFilter}
        onChange={onResultFilterChange}
      />
      <div id="results-list">{rows.length === 0 ? <p className="muted">No results with this verdict.</p> : <Cases results={rows} />}</div>
    </>
  );
}

export function RunSummaryPanel({ run, resultFilter, onResultFilterChange, groupBy, onGroupByChange }: RunSummaryPanelProps) {
  return (
    <section className="card run-summary">
      <div className="card-body">
        <h2>Run Summary</h2>
        {run.kind === 'idle' && <p>No run yet</p>}
        {run.kind === 'loading' && <p className="spinner">Running…</p>}
        {run.kind === 'error' && (
          <div className="error" role="alert">
            <strong>{run.error.code}</strong>: {run.error.message}
          </div>
        )}
        {run.kind === 'result' && <Report run={run.run} resultFilter={resultFilter} onResultFilterChange={onResultFilterChange} groupBy={groupBy} onGroupByChange={onGroupByChange} />}
      </div>
    </section>
  );
}
