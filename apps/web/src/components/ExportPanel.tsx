import type { ExportPlaywrightResponse } from '@studio/contracts';
import { useState } from 'react';
import type { ExportState } from '../state/studio-state.js';
import { copyText, downloadName, toBlobParts } from './export-download.js';
import { Card } from './ui/Card.js';
import { StatusBadge } from './ui/StatusBadge.js';

type CopyStatus = 'idle' | 'copied' | 'failed';

function download(response: ExportPlaywrightResponse): void {
  const url = URL.createObjectURL(new Blob(toBlobParts(response.source), { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = downloadName(response.filename);
  try {
    link.click();
  } finally {
    // After the click has been handled: revoking at once can race the download in some browsers.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function Result({ response }: { response: ExportPlaywrightResponse }) {
  const [copy, setCopy] = useState<CopyStatus>('idle');
  const onCopy = (): void => {
    void copyText(navigator.clipboard, response.source).then((copied) => setCopy(copied ? 'copied' : 'failed'));
  };
  return (
    <>
      <p className={response.dataSource === 'fallback' ? 'badge offline' : 'badge live'}>
        {response.dataSource === 'fallback' ? 'FALLBACK (synthetic)' : 'Live target (not E2-verified)'}
      </p>
      <p>
        {response.filename} · default environment {response.environmentId}
      </p>
      {response.warnings.length > 0 && (
        <>
          <h3>Warnings</h3>
          <ul role="list">
            {response.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </>
      )}
      <table className="test-table">
        <thead>
          <tr>
            <th>Case</th>
            <th>Request</th>
            <th>Export</th>
          </tr>
        </thead>
        <tbody>
          {response.cases.map((c) => (
            <tr key={c.caseId}>
              <td>
                {c.caseId}
                {c.credentialRef != null && (
                  <>
                    <br />
                    <small>{`Credential reference: ${c.credentialRef} (resolved outside this file)`}</small>
                  </>
                )}
              </td>
              <td>
                {c.method} {c.pathTemplate}
                {c.intentionalFailure ? ' (CH-07 demo)' : ''}
              </td>
              <td>
                {c.status === 'blocked' ? <StatusBadge tone="blocked">{`blocked${c.reason === undefined ? '' : ` (${c.reason})`}`}</StatusBadge> : `${c.status}${c.reason === undefined ? '' : ` (${c.reason})`}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <button type="button" onClick={onCopy}>
          Copy
        </button>
        <button type="button" onClick={() => download(response)}>
          Download
        </button>
        {copy === 'copied' && <span role="status">Copied</span>}
        {copy === 'failed' && <span role="status">Copy failed</span>}
      </div>
      <pre className="body">
        <code>{response.source}</code>
      </pre>
      <h3>Setup</h3>
      <p>Install: {response.setup.dependencies.join(', ')}</p>
      <ul role="list">
        {response.setup.envVars.map((v) => (
          <li key={v.name}>
            <code>{v.name}</code> ({v.required ? 'required' : 'optional'}): {v.description}
          </li>
        ))}
      </ul>
      <p>
        Run: <code>{response.setup.command}</code>
      </p>
      <ul role="list">
        {response.setup.notes.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
    </>
  );
}

export function ExportPanel({ exportState }: { exportState: ExportState }) {
  if (exportState.kind === 'idle') return null;
  return (
    <Card title="Playwright Export" className="export">
      {exportState.kind === 'loading' && <p className="spinner">Exporting…</p>}
      {exportState.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{exportState.error.code}</strong>: {exportState.error.message}
          {exportState.error.details !== undefined && (
            <ul>
              {exportState.error.details.map((d) => (
                <li key={`${d.path}:${d.message}`}>
                  {d.path === '' ? '' : `${d.path}: `}
                  {d.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {exportState.kind === 'result' && <Result response={exportState.response} />}
    </Card>
  );
}
