import type { ImportStatus, ImportMode } from '../state/studio-state.js';
import { Card } from './ui/Card.js';
import { Tabs } from './ui/Tabs.js';

export const MAX_UPLOAD_BYTES = 1_048_576;

export interface ImportPanelProps {
  mode: ImportMode;
  url: string;
  status: ImportStatus;
  onModeChange: (mode: ImportMode) => void;
  onUrlChange: (url: string) => void;
  onImportUrl: () => void;
  onFile: (file: File) => void;
}

const MODES: { id: ImportMode; label: string }[] = [
  { id: 'swagger-ui-url', label: 'Swagger UI URL' },
  { id: 'spec-url', label: 'OpenAPI URL' },
  { id: 'file', label: 'File' },
];

export function ImportPanel(props: ImportPanelProps) {
  const { mode, status } = props;
  return (
    <Card title="Import OpenAPI" className="import-panel">
      <Tabs label="Import method" idPrefix="import" panelId="import-source" tabs={MODES} active={mode} onChange={props.onModeChange} />
      <div id="import-source">
        {mode === 'file' ? (
          <div className="field">
            <label htmlFor="import-file">OpenAPI file (.json, .yaml, .yml; max 1 MiB)</label>
            <input
              id="import-file"
              type="file"
              accept=".json,.yaml,.yml"
              disabled={status.kind === 'loading'}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file !== undefined) props.onFile(file);
              }}
            />
          </div>
        ) : (
          <div className="field">
            <label htmlFor="import-url">{mode === 'swagger-ui-url' ? 'Swagger UI URL' : 'OpenAPI URL'}</label>
            <div className="input-row">
              <input
                id="import-url"
                type="url"
                placeholder={mode === 'swagger-ui-url' ? 'https://charge-api.qacraft.org/docs' : 'https://charge-api.qacraft.org/openapi.json'}
                value={props.url}
                onChange={(e) => props.onUrlChange(e.target.value)}
              />
              <button type="button" disabled={status.kind === 'loading' || props.url.trim() === ''} onClick={props.onImportUrl}>
                Import
              </button>
            </div>
          </div>
        )}
      </div>
      {status.kind === 'loading' && <p className="spinner">Importing…</p>}
      {status.kind === 'ok' && (
        <p className="success">
          Imported {status.title} v{status.version} — {status.operationCount} operations ({status.dataClass})
        </p>
      )}
      {status.kind === 'ok' && status.warnings.length > 0 && (
        <ul className="warnings">
          {status.warnings.slice(0, 10).map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {status.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{status.error.code}</strong>: {status.error.message}
          {status.error.details !== undefined && (
            <ul>
              {status.error.details.map((d) => (
                <li key={`${d.path}:${d.message}`}>
                  {d.path === '' ? '' : `${d.path}: `}
                  {d.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
