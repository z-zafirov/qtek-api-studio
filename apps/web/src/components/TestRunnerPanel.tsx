import type { EnvironmentSummary } from '@studio/contracts';
import type { RunState } from '../state/studio-state.js';
import { Card } from './ui/Card.js';

export interface TestRunnerPanelProps {
  selectedCount: number;
  /** From the backend preflight; never computed here. */
  eligibleCount: number;
  environment?: EnvironmentSummary;
  includeIntentionalFailure: boolean;
  /** The CH-07 demo runs for the active operation. */
  canRunDemo: boolean;
  running: boolean;
  run: RunState;
  onToggleIntentionalFailure: () => void;
  onRunSelected: () => void;
  onRunAllEligible: () => void;
  onRunDemo: () => void;
  onViewReports: () => void;
}

export function TestRunnerPanel(props: TestRunnerPanelProps) {
  const { environment, run } = props;
  return (
    <Card title="Test Runner" icon="runner">
      <dl className="summary-list">
        <div>Selected cases: {props.selectedCount}</div>
        <div>Eligible cases: {props.eligibleCount}</div>
        <div>{environment === undefined ? 'Environment: none' : `Environment: ${environment.label} · ${environment.mode === 'live' ? 'LIVE' : 'OFFLINE'}`}</div>
        <div>Execution: sequential, one case at a time, no retries</div>
      </dl>
      <p>
        <button type="button" disabled={props.running || props.selectedCount === 0} onClick={props.onRunSelected}>
          {`Run Selected (${props.selectedCount})`}
        </button>{' '}
        <button type="button" disabled={props.running || props.eligibleCount === 0} onClick={props.onRunAllEligible}>
          {`Run All Eligible (${props.eligibleCount})`}
        </button>
      </p>
      {run.kind === 'loading' && <p className="spinner">Running…</p>}
      {run.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{run.error.code}</strong>: {run.error.message}
        </div>
      )}
      {run.kind === 'result' && (
        <p>
          {`Last run: ${run.run.report.counts.passed} passed, ${run.run.report.counts.failed} failed, ${run.run.report.counts.errors} errors, ${run.run.report.counts.skipped} skipped. `}
          <button type="button" className="link" onClick={props.onViewReports}>
            View report
          </button>
        </p>
      )}
      <details>
        <summary>Intentional-failure demo (CH-07, legacy inline run)</summary>
        <p className="muted">A demo that does not use stored cases: it generates positive cases for the active operation and runs them inline.</p>
        <p>
          <label className="check">
            <input type="checkbox" checked={props.includeIntentionalFailure} onChange={props.onToggleIntentionalFailure} />
            Add CH-07 — Intentional demonstration failure — not a confirmed QACraft Charge defect.
          </label>
        </p>
        <button type="button" disabled={props.running || !props.canRunDemo} onClick={props.onRunDemo}>
          Run CH-07 demo
        </button>
      </details>
    </Card>
  );
}
