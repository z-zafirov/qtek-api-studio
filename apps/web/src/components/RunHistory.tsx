import type { RunSummary } from '@studio/contracts';
import { formatRatio, type RunsState } from '../state/studio-state.js';
import { Card } from './ui/Card.js';

const byNewest = (a: RunSummary, b: RunSummary): number => Date.parse(b.startedAt) - Date.parse(a.startedAt);

export interface RunHistoryProps {
  runs: RunsState;
  onOpen: (id: string) => void;
}

export function RunHistory({ runs, onOpen }: RunHistoryProps) {
  return (
    <Card title="Run history" icon="clock" className="run-history">
      {runs.kind === 'loading' && <p className="spinner">Loading runs…</p>}
      {runs.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{runs.error.code}</strong>: {runs.error.message}
        </div>
      )}
      {runs.kind === 'ok' && (
        <>
          <p className="muted">Stored in memory; lost on restart</p>
          {runs.response.runs.length === 0 ? (
            <p>No stored runs yet</p>
          ) : (
            <table className="test-table">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Started</th>
                  <th>Environment</th>
                  <th>Status</th>
                  <th>Counts</th>
                  <th>Pass rate</th>
                  <th>Requested</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...runs.response.runs].sort(byNewest).map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>{r.startedAt}</td>
                    <td>{r.environmentId}</td>
                    <td>{r.status}</td>
                    <td>{`${r.counts.passed} passed · ${r.counts.failed} failed · ${r.counts.errors} errors · ${r.counts.skipped} skipped`}</td>
                    <td>{formatRatio(r.passRate.numerator, r.passRate.denominator, r.passRate.value)}</td>
                    <td>{r.selection === undefined ? '—' : `Requested ${r.selection.requested}`}</td>
                    <td>
                      <button type="button" onClick={() => onOpen(r.id)}>
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </Card>
  );
}
