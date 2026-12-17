import type { ExecutionResult, ResponseBody } from '@studio/contracts';
import { useState } from 'react';
import type { ExecutionState, ResponseTab } from '../state/studio-state.js';
import { copyText } from './export-download.js';
import { Card } from './ui/Card.js';
import { TabPanel, Tabs } from './ui/Tabs.js';

type ResponseResult = Extract<ExecutionResult, { outcome: 'response' }>;

const bodyText = (body: ResponseBody, pretty: boolean): string =>
  body.kind === 'json' ? JSON.stringify(body.value, null, pretty ? 2 : 0) : body.kind === 'text' ? body.value : '';

/** What the tab shows as text, and therefore what Copy puts on the clipboard. */
export function tabContent(result: ResponseResult, tab: ResponseTab): string {
  if (tab === 'headers') return Object.entries(result.safeHeaders).map(([name, value]) => `${name}: ${value}`).join('\n');
  return bodyText(result.body, tab === 'pretty');
}

function Body({ body, pretty }: { body: ResponseBody; pretty: boolean }) {
  switch (body.kind) {
    case 'json':
    case 'text':
      return <pre className="body">{bodyText(body, pretty)}</pre>;
    case 'empty':
      return <p className="muted">Empty body</p>;
    case 'binary':
      return <p className="muted">Binary body: {body.bytes} bytes (not displayed)</p>;
  }
}

function CopyButton({ text }: { text: string }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <div className="row">
      <button
        type="button"
        className="secondary"
        disabled={text === ''}
        onClick={() => void copyText(navigator.clipboard, text).then((ok) => setCopy(ok ? 'copied' : 'failed'))}
      >
        Copy
      </button>
      {copy !== 'idle' && <span role="status">{copy === 'copied' ? 'Copied' : 'Copy failed'}</span>}
    </div>
  );
}

const TABS: { id: ResponseTab; label: string }[] = [
  { id: 'pretty', label: 'Pretty' },
  { id: 'raw', label: 'Raw' },
  { id: 'headers', label: 'Headers' },
];

function Result({ result, tab, onTabChange }: { result: ExecutionResult; tab: ResponseTab; onTabChange: (tab: ResponseTab) => void }) {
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
      <p className="response-status">
        <strong className={result.statusCode >= 400 ? 'status bad' : 'status ok'}>
          {result.statusCode} {result.statusText}
        </strong>
        <span>{Math.round(result.durationMs)} ms</span> <span className="muted">{result.contentType ?? 'no content type'}</span>
      </p>
      <p className="muted">
        {result.request.method} {result.request.url}
      </p>
      {result.redirectBlocked !== undefined && (
        <p className="notice">Redirect not followed{result.redirectBlocked.location === null ? '' : `: Location ${result.redirectBlocked.location}`}</p>
      )}
      <Tabs label="Response views" idPrefix="response" tabs={TABS} active={tab} onChange={onTabChange} />
      <TabPanel id="pretty" idPrefix="response" active={tab === 'pretty'}>
        <Body body={result.body} pretty />
      </TabPanel>
      <TabPanel id="raw" idPrefix="response" active={tab === 'raw'}>
        <Body body={result.body} pretty={false} />
      </TabPanel>
      <TabPanel id="headers" idPrefix="response" active={tab === 'headers'}>
        <ul className="headers">
          {Object.entries(result.safeHeaders).map(([name, value]) => (
            <li key={name}>
              <code>{name}</code>: {value}
            </li>
          ))}
        </ul>
      </TabPanel>
      <CopyButton key={tab} text={tabContent(result, tab)} />
    </div>
  );
}

export interface ResponseViewerProps {
  execution: ExecutionState;
  responseTab: ResponseTab;
  onResponseTabChange: (tab: ResponseTab) => void;
}

export function ResponseViewer({ execution, responseTab, onResponseTabChange }: ResponseViewerProps) {
  return (
    <Card title="Response" className="viewer">
      {execution.kind === 'idle' && <p>No response yet. Send a request.</p>}
      {execution.kind === 'loading' && <p className="spinner">Sending…</p>}
      {execution.kind === 'result' && <Result result={execution.result} tab={responseTab} onTabChange={onResponseTabChange} />}
      {execution.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{execution.error.code}</strong>: {execution.error.message}
          {execution.error.reason !== undefined && <p>Blocked by policy ({execution.error.reason})</p>}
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
    </Card>
  );
}
