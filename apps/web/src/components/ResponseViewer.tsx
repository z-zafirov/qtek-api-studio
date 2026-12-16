import type { ExecutionResult, ResponseBody } from '@studio/contracts';
import type { ExecutionState } from '../state/studio-state.js';

function Body({ body }: { body: ResponseBody }) {
  switch (body.kind) {
    case 'json':
      return <pre className="body">{JSON.stringify(body.value, null, 2)}</pre>;
    case 'text':
      return <pre className="body">{body.value}</pre>;
    case 'empty':
      return <p className="muted">Empty body</p>;
    case 'binary':
      return <p className="muted">Binary body: {body.bytes} bytes (not displayed)</p>;
  }
}

function Result({ result }: { result: ExecutionResult }) {
  if (result.outcome === 'transport-error') {
    return (
      <div className="error" role="alert">
        <strong>{result.error.code}</strong>: {result.error.message} ({Math.round(result.durationMs)} ms)
        <p className="muted">
          {result.request.method} {result.request.url}
        </p>
      </div>
    );
  }
  return (
    <div className="response">
      <p>
        <strong className={result.statusCode >= 400 ? 'status bad' : 'status ok'}>
          {result.statusCode} {result.statusText}
        </strong>{' '}
        <span>{Math.round(result.durationMs)} ms</span> <span className="muted">{result.contentType ?? 'no content type'}</span>
      </p>
      <p className="muted">
        {result.request.method} {result.request.url}
      </p>
      {result.redirectBlocked !== undefined && (
        <p className="notice">Redirect not followed{result.redirectBlocked.location === null ? '' : `: Location ${result.redirectBlocked.location}`}</p>
      )}
      <ul className="headers">
        {Object.entries(result.safeHeaders).map(([name, value]) => (
          <li key={name}>
            <code>{name}</code>: {value}
          </li>
        ))}
      </ul>
      <Body body={result.body} />
    </div>
  );
}

export function ResponseViewer({ execution }: { execution: ExecutionState }) {
  return (
    <section className="panel viewer">
      <h2>Response</h2>
      {execution.kind === 'idle' && <p>No response yet. Send a request.</p>}
      {execution.kind === 'loading' && <p className="spinner">Sending…</p>}
      {execution.kind === 'result' && <Result result={execution.result} />}
      {execution.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{execution.error.code}</strong>: {execution.error.message}
          {execution.error.details !== undefined && (
            <ul>
              {execution.error.details.map((d) => (
                <li key={`${d.path}:${d.message}`}>
                  {d.path}: {d.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
