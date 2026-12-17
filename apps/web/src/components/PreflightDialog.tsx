import type { AuthProfileStatus, CaseEligibility, PreflightResponse } from '@studio/contracts';
import { refKey, type PreflightState } from '../state/suite-state.js';
import { Dialog } from './ui/Dialog.js';

export interface PreflightDialogViewProps {
  preflight: PreflightState;
  /** The selected auth profile's status, for the facts block. */
  authStatus?: AuthProfileStatus;
  environmentId?: string;
  profileId?: string;
  running: boolean;
  onToggleConfirm: (refKey: string, confirmed: boolean) => void;
  onConfirmAll: (confirmed: boolean) => void;
  onRun: () => void;
  onClose: () => void;
}

const resourceOf = (c: CaseEligibility): string => c.path;

function Summary({ response }: { response: PreflightResponse }) {
  const { summary, environment, limits } = response;
  const blocked = response.cases.filter((c) => !c.executable);
  return (
    <>
      <ul className="facts">
        <li>{`Environment: ${environment.label} · ${environment.verification === 'synthetic-fallback' ? 'FALLBACK' : environment.mode === 'live' ? 'LIVE' : environment.mode.toUpperCase()} · ${environment.verification}`}</li>
        <li>{`Allowed methods: ${environment.allowedMethods.join(', ')}`}</li>
        <li>{`Selected: ${summary.selected}`}</li>
        <li>{`Eligible: ${response.eligibleRefs.length}`}</li>
        <li>{`Blocked: ${blocked.length}`}</li>
        <li>{`Total stored: ${summary.total}`}</li>
      </ul>
      <ul className="facts">
        <li>{`Protected operations: ${summary.protectedOps}`}</li>
        <li>{`State-changing operations: ${summary.stateChangingOps}`}</li>
        <li>{`State-changing cases: ${summary.stateChangingCases}`}</li>
        <li>{`Missing credentials: ${summary.missingCredentials.length === 0 ? 'none' : summary.missingCredentials.join(', ')}`}</li>
        <li>{`Missing approvals: ${summary.missingApprovals}`}</li>
        <li>{`Unresolved data: ${summary.unresolvedPrecondition}`}</li>
        <li>{`Invalid: ${summary.invalid}`}</li>
        <li>{`Stale: ${summary.stale}`}</li>
      </ul>
      <p className="muted">{`max ${limits.maxCasesPerRun} cases per run · ${limits.runTimeoutMs / 1000} s per run · sequential · no retries · ${limits.maxStoredRuns} stored runs`}</p>
    </>
  );
}

function AuthFacts({ status }: { status: AuthProfileStatus | undefined }) {
  if (status === undefined) return <p className="muted">Auth profile: none selected (anonymous)</p>;
  return (
    <p>
      {`Auth profile: ${status.label} · ${status.state} · ${status.tokenAvailable ? 'token available' : 'no token'}`}
      {status.expiresAt !== undefined && ` · expires ${new Date(status.expiresAt).toLocaleString()}`}
    </p>
  );
}

export function PreflightDialogView(props: PreflightDialogViewProps) {
  const { preflight } = props;
  const open = preflight.kind !== 'idle';
  let body;
  let footerRun;
  if (preflight.kind === 'loading') body = <p className="spinner">Checking eligibility…</p>;
  else if (preflight.kind === 'error') {
    body = (
      <div className="error" role="alert">
        <strong>{preflight.error.code}</strong>: {preflight.error.message}
      </div>
    );
  } else if (preflight.kind === 'ready') {
    const { response, confirmed, nextBatch } = preflight;
    const plan = response.batchPlan;
    const batches = plan.batches;
    const batch = plan.required ? (batches[nextBatch] ?? []) : nextBatch >= 1 ? [] : response.eligibleRefs;
    const blocked = response.cases.filter((c) => !c.executable);
    const needing = response.cases.filter((c) => response.confirmationRequired.some((r) => refKey(r) === refKey(c.ref)));
    const nothing = response.eligibleRefs.length === 0;
    const allRun = nextBatch >= (plan.required ? batches.length : 1);
    const label = allRun ? (plan.required ? 'All batches run' : 'Run complete') : plan.required ? `Run batch ${nextBatch + 1} of ${batches.length} (${batch.length} cases)` : `Run ${batch.length} eligible cases`;
    footerRun = (
      <button type="button" disabled={props.running || batch.length === 0} onClick={props.onRun}>
        {label}
      </button>
    );
    body = (
      <div className="preflight-dialog">
        <Summary response={response} />
        <AuthFacts status={props.authStatus} />
        {response.warnings.length > 0 && (
          <ul className="notice">
            {response.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        {nothing && <p className="notice">Nothing to run: all selected cases are blocked (see list)</p>}
        {plan.required && (
          <div className="notice">
            <p>{plan.message}</p>
            <p>{nextBatch < batches.length ? `Batch ${nextBatch + 1} of ${batches.length} ready — one explicit click per batch.` : 'All batches have run.'}</p>
            <ul>
              {batches.map((b, i) => (
                <li key={i}>{`Batch ${i + 1}: ${b.length} cases${i < nextBatch ? ' (done)' : ''}`}</li>
              ))}
            </ul>
          </div>
        )}
        {needing.length > 0 && (
          <section className="tone-danger" aria-label="State-changing requests">
            <h3>State-changing requests</h3>
            <ul>
              {needing.map((c) => {
                const key = refKey(c.ref);
                return (
                  <li key={key}>
                    <label className="check">
                      <input type="checkbox" checked={confirmed.includes(key)} onChange={(e) => props.onToggleConfirm(key, e.target.checked)} />
                      {`${c.method} ${c.operationId} ${resourceOf(c)} · ${props.environmentId ?? response.environment.id} · profile ${c.credentialRef ?? props.profileId ?? 'none'}`}
                    </label>
                  </li>
                );
              })}
            </ul>
            <label className="check">
              <input type="checkbox" checked={confirmed.length === needing.length} onChange={(e) => props.onConfirmAll(e.target.checked)} />
              {`Confirm all ${needing.length} state-changing requests`}
            </label>
            <p className="muted">Confirmation does not override server policy: the server rechecks authorization before each request.</p>
          </section>
        )}
        {blocked.length > 0 && (
          <details>
            <summary>{`Blocked cases (${blocked.length})`}</summary>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Method</th>
                  <th>Path</th>
                  <th>Reasons</th>
                </tr>
              </thead>
              <tbody>
                {blocked.map((c) => (
                  <tr key={refKey(c.ref)}>
                    <td>{c.name}</td>
                    <td>{c.method}</td>
                    <td>{c.path}</td>
                    <td>{c.reasons.map((r) => r.message).join('; ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </div>
    );
  }
  const danger = preflight.kind === 'ready' && preflight.response.confirmationRequired.length > 0;
  return (
    <Dialog
      open={open}
      title="Preflight"
      variant="modal"
      tone={danger ? 'danger' : 'default'}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className="secondary" disabled={props.running} onClick={props.onClose}>
            Cancel
          </button>
          {footerRun}
        </>
      }
    >
      {open && body}
    </Dialog>
  );
}
