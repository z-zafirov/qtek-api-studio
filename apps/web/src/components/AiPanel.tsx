import type { AiAssistRequest, ApiOperation, TestRunResult } from '@studio/contracts';
import { assertionSummary, requestSummary, type AiState } from '../state/studio-state.js';
import { AI_UNAVAILABLE } from './AiAssistantCard.js';
import { Card } from './ui/Card.js';

export interface AiPanelProps {
  status: AiState['status'];
  operation?: ApiOperation;
  /** Undefined until a collection, an operation and an environment are chosen. */
  coverageRequest?: Extract<AiAssistRequest, { action: 'coverage-suggestions' }>;
  runId?: string;
  failedResults: TestRunResult[];
  preview: AiState['preview'];
  assist: AiState['assist'];
  /** The result whose context "What is sent" shows. */
  contextFrom: AiState['contextFrom'];
  /** Proposal ids already added to the stored suite. */
  acceptedIds: readonly string[];
  /** Proposals whose adoption request is in flight; their button stays disabled so one click stores one case. */
  pendingIds?: readonly string[];
  /** False while a preview or an assist is in flight. */
  canRequest: boolean;
  onPreview: (req: AiAssistRequest) => void;
  onAssist: (req: AiAssistRequest) => void;
  onAccept: (caseId: string) => void;
}

const MAX_FAILED_SHOWN = 20;

function Failure({ message, code }: { message: string; code: string }) {
  return (
    <div className="error" role="alert">
      <strong>{code}</strong>: {message}
    </div>
  );
}

function Requests({ title, request, sendable, busy, onPreview, onAssist }: { title: string; request: AiAssistRequest; sendable: boolean; busy: boolean; onPreview: AiPanelProps['onPreview']; onAssist: AiPanelProps['onAssist'] }) {
  const isCoverage = request.action === 'coverage-suggestions';
  return (
    <div className="row">
      <span>{title}</span>
      <button type="button" disabled={busy} onClick={() => onPreview(request)}>
        {isCoverage ? 'Preview what is sent' : 'Preview'}
      </button>
      <button type="button" disabled={busy || !sendable} onClick={() => onAssist(request)}>
        {isCoverage ? 'Ask for suggestions' : 'Analyze'}
      </button>
    </div>
  );
}

export function AiPanel(props: AiPanelProps) {
  const { status, assist, preview, operation } = props;
  const busy = !props.canRequest;
  const sendable = status.kind === 'ok' && status.status.available;
  const fromAssist = assist.kind === 'result' ? assist.result.context : undefined;
  const fromPreview = preview.kind === 'result' ? preview.result.context : undefined;
  const shown = props.contextFrom === 'assist' ? (fromAssist ?? fromPreview) : (fromPreview ?? fromAssist);
  const inactive = status.kind === 'ok' && !status.status.available;
  return (
    <Card title="AI Assistant" icon="ai" className={inactive ? 'ai inactive' : 'ai'}>
      {status.kind === 'loading' && <p className="spinner">AI mode loading…</p>}
      {status.kind === 'error' && (
        <>
          <p>AI mode: unknown — nothing is sent</p>
          <Failure code={status.error.code} message={status.error.message} />
        </>
      )}
      {status.kind === 'ok' && (
        <>
          <p>
            AI mode: {status.status.mode} <span className={status.status.label === 'LIVE' ? 'badge live' : 'badge offline'}>{status.status.label}</span>
            {status.status.provider !== null && <span className="muted"> {status.status.provider.label}</span>}
          </p>
          {inactive && <p>{AI_UNAVAILABLE}</p>}
          {inactive && <p className="notice">{status.status.mode === 'disabled' ? 'AI is disabled — nothing is sent' : 'AI is unavailable — nothing is sent'}</p>}
          <ul className="muted">
            {status.status.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </>
      )}

      <h3>Coverage suggestions</h3>
      {props.coverageRequest === undefined || operation === undefined ? (
        <p>Select an operation to ask for coverage suggestions.</p>
      ) : (
        <Requests title={`${operation.method} ${operation.path}`} request={props.coverageRequest} sendable={sendable} busy={busy} onPreview={props.onPreview} onAssist={props.onAssist} />
      )}

      <h3>Failure analysis</h3>
      {props.runId === undefined || props.failedResults.length === 0 ? (
        <p>Run tests to analyse a failed or errored result.</p>
      ) : (
        props.failedResults.slice(0, MAX_FAILED_SHOWN).map((r) => (
          <Requests
            key={r.testCaseId}
            title={`${r.testCaseId} (${r.verdict})`}
            request={{ action: 'failure-analysis', runId: props.runId as string, testCaseId: r.testCaseId }}
            sendable={sendable}
            busy={busy}
            onPreview={props.onPreview}
            onAssist={props.onAssist}
          />
        ))
      )}

      {(preview.kind === 'loading' || assist.kind === 'loading') && <p className="spinner">Working…</p>}
      {preview.kind === 'error' && <Failure code={preview.error.code} message={preview.error.message} />}
      {assist.kind === 'error' && <Failure code={assist.error.code} message={assist.error.message} />}

      {shown !== undefined && (
        <section>
          <h3>What is sent</h3>
          <p className="muted">Exactly this object is the provider's input; headers, bodies, examples and credentials are never part of it.</p>
          <pre className="body">{JSON.stringify(shown, null, 2)}</pre>
        </section>
      )}

      {assist.kind === 'result' && (
        <section>
          <h3>
            Result <span className={assist.result.label === 'LIVE' ? 'badge live' : 'badge offline'}>{assist.result.label}</span>
          </h3>
          <p>{assist.result.summary}</p>
          {assist.result.suggestions.length > 0 && (
            <ul>
              {assist.result.suggestions.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          )}
          {assist.result.proposedTests.length > 0 && (
            <table className="test-table">
              <thead>
                <tr>
                  <th>Id</th>
                  <th>Request</th>
                  <th>Assertions</th>
                  <th>Review</th>
                  <th>Rationale</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {assist.result.proposedTests.map((p) => (
                  <tr key={p.id}>
                    <td>{p.id}</td>
                    <td>{operation !== undefined && operation.id === p.operationId ? requestSummary(operation, p.request) : p.operationId}</td>
                    <td>{p.assertions.map(assertionSummary).join(', ')}</td>
                    <td>
                      <span className="badge offline">Needs review</span>
                    </td>
                    <td>{p.rationale}</td>
                    <td>
                      {props.acceptedIds.includes(p.id) ? (
                        <button type="button" disabled>
                          Added
                        </button>
                      ) : (
                        <button type="button" disabled={props.pendingIds?.includes(p.id) === true} onClick={() => props.onAccept(p.id)}>
                          Add as test case (review required)
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {assist.result.rejected.length > 0 && (
            <>
              <h4>Rejected proposals</h4>
              <ul className="warnings">
                {assist.result.rejected.map((r) => (
                  <li key={`${r.index}:${r.reason}`}>
                    #{r.index}: {r.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </Card>
  );
}
