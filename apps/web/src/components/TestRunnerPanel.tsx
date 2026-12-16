import type { EnvironmentSummary } from '@studio/contracts';
import type { RunState } from '../state/studio-state.js';
import { Card } from './ui/Card.js';

export interface TestRunnerPanelProps {
  selectedCount: number;
  environment?: EnvironmentSummary;
  /** False until there are cases (generated or accepted AI proposals): the demo case is reset by every generation. */
  hasDesign: boolean;
  includeIntentionalFailure: boolean;
  canRun: boolean;
  running: boolean;
  run: RunState;
  onToggleIntentionalFailure: () => void;
  onRun: () => void;
  onViewReports: () => void;
}

export function TestRunnerPanel(props: TestRunnerPanelProps) {
  const { environment, run } = props;
  return (
    <Card title="Test Runner" icon="runner">
      <dl className="summary-list">
        <div>Selected cases: {props.selectedCount}</div>
        <div>{environment === undefined ? 'Environment: none' : `Environment: ${environment.label} · ${environment.mode === 'live' ? 'LIVE' : 'OFFLINE'}`}</div>
        <div>Execution: sequential, one case at a time, no retries</div>
      </dl>
      {!props.hasDesign && <p className="muted">Generate and select cases in Test Designer first.</p>}
      <p>
        <label className="check">
          <input type="checkbox" disabled={!props.hasDesign} checked={props.includeIntentionalFailure} onChange={props.onToggleIntentionalFailure} />
          Add CH-07 — Intentional demonstration failure — not a confirmed QACraft Charge defect.
        </label>
      </p>
      <button type="button" disabled={!props.canRun || props.running} onClick={props.onRun}>
        Run selected ({props.selectedCount})
      </button>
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
    </Card>
  );
}
