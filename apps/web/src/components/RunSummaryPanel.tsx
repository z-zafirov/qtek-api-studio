import type { TestRunDetail, TestRunResult } from '@studio/contracts';
import { formatRatio, type RunState } from '../state/studio-state.js';

const DEMO_LABEL = 'demo: intentional failure, not a Charge defect';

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
              {r.testCaseId}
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
              <span className={`verdict ${r.verdict}`}>{r.verdict}</span>
            </td>
            <td>{r.statusCode ?? '—'}</td>
            <td>{ms(r.durationMs)}</td>
            <td>
              {r.assertionResults.length === 0 ? (
                '—'
              ) : (
                <ul>
                  {r.assertionResults.map((a, index) => (
                    <li key={`${a.type}:${index}`}>
                      {a.passed ? '✓' : '✗'} {a.message ?? a.type}
                    </li>
                  ))}
                </ul>
              )}
            </td>
            <td>{reason(r)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function RunSummaryPanel({ run }: { run: RunState }) {
  return (
    <section className="panel run-summary">
      <h2>Run Summary</h2>
      {run.kind === 'idle' && <p>No run yet</p>}
      {run.kind === 'loading' && <p className="spinner">Running…</p>}
      {run.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{run.error.code}</strong>: {run.error.message}
        </div>
      )}
      {run.kind === 'result' && (
        <>
          <p>
            <span className={run.run.report.dataSource.kind === 'fallback' ? 'badge offline' : 'badge live'}>{run.run.report.dataSource.label}</span>
          </p>
          {run.run.status === 'timed-out' && (
            <div className="error" role="alert">
              Run timed out after {run.run.limits.runTimeoutMs} ms: unfinished cases are shown as error or skipped.
            </div>
          )}
          <Counts run={run.run} />
          <Cases results={run.run.results} />
        </>
      )}
    </section>
  );
}
