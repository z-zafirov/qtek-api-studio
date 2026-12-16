import type { ImportStatus, ImportMode } from '../state/studio-state.js';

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

const MODES: { mode: ImportMode; label: string }[] = [
  { mode: 'swagger-ui-url', label: 'Swagger UI URL' },
  { mode: 'spec-url', label: 'OpenAPI URL' },
  { mode: 'file', label: 'File' },
];

export function ImportPanel(props: ImportPanelProps) {
  const { mode, status } = props;
  return (
    <section className="panel import-panel">
      <h2>Import OpenAPI</h2>
      <div className="tabs" role="tablist">
        {MODES.map((m) => (
          <button
            key={m.mode}
            type="button"
            role="tab"
            aria-selected={m.mode === mode}
            className={m.mode === mode ? 'tab selected' : 'tab'}
            onClick={() => props.onModeChange(m.mode)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {mode === 'file' ? (
        <label>
          OpenAPI file (.json, .yaml, .yml; max 1 MiB)
          <input
            type="file"
            accept=".json,.yaml,.yml"
            disabled={status.kind === 'loading'}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file !== undefined) props.onFile(file);
            }}
          />
        </label>
      ) : (
        <div className="row">
          <input
            type="url"
            aria-label={mode === 'swagger-ui-url' ? 'Swagger UI URL' : 'OpenAPI URL'}
            placeholder={mode === 'swagger-ui-url' ? 'https://charge-api.qacraft.org/docs' : 'https://charge-api.qacraft.org/openapi.json'}
            value={props.url}
            onChange={(e) => props.onUrlChange(e.target.value)}
          />
          <button type="button" disabled={status.kind === 'loading' || props.url.trim() === ''} onClick={props.onImportUrl}>
            Import
          </button>
        </div>
      )}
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
    </section>
  );
}
