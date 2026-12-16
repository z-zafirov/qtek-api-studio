import type { ApiOperation, CredentialRefSummary, EnvironmentSummary, ParameterDefinition } from '@studio/contracts';
import { bodyJsonError, jsonBodyMedia, missingRequired, type RequestDraft } from '../state/studio-state.js';
import { EnvironmentStatus } from './EnvironmentStatus.js';

export interface RequestBuilderProps {
  operation?: ApiOperation;
  draft?: RequestDraft;
  environments: EnvironmentSummary[];
  credentials: CredentialRefSummary[];
  sending: boolean;
  onDraftChange: (patch: Partial<RequestDraft>) => void;
  onParamChange: (location: 'pathParams' | 'queryParams' | 'headers', name: string, value: string) => void;
  onSend: () => void;
}

const LOCATIONS = [
  { location: 'path', field: 'pathParams', title: 'Path parameters' },
  { location: 'query', field: 'queryParams', title: 'Query parameters' },
  { location: 'header', field: 'headers', title: 'Headers' },
] as const;

function ParameterRow(props: { param: ParameterDefinition; value: string; onChange: (value: string) => void }) {
  const { param } = props;
  return (
    <div className="param-row">
      <label>
        <span className="param-name">{param.name}</span>
        {param.required && (
          <span className="required">
            {' '}
            * <span className="required-text">required</span>
          </span>
        )}
        <input value={props.value} onChange={(e) => props.onChange(e.target.value)} disabled={!param.serialization.supported} />
      </label>
      {!param.serialization.supported && <span className="muted">Unsupported serialization ({param.serialization.style})</span>}
      {param.description !== undefined && <span className="muted">{param.description}</span>}
    </div>
  );
}

export function RequestBuilder(props: RequestBuilderProps) {
  const { operation, draft } = props;
  const enabled = props.environments.filter((e) => e.status === 'enabled');
  if (operation === undefined || draft === undefined) {
    return (
      <section className="panel builder">
        <h2>Request</h2>
        <p>Select an operation to build a request.</p>
      </section>
    );
  }
  const missing = missingRequired(operation, draft);
  const bodyError = bodyJsonError(draft);
  const environment = props.environments.find((e) => e.id === draft.environmentId);
  const hasBody = jsonBodyMedia(operation) !== undefined;
  const blocked = missing.length > 0 || bodyError !== null || draft.environmentId === '' || props.sending;
  return (
    <section className="panel builder">
      <h2>Request</h2>
      <p>
        <span className={`method-badge ${operation.method.toLowerCase()}`}>{operation.method}</span> <code>{operation.path}</code>
      </p>
      <label>
        Environment
        <select value={draft.environmentId} onChange={(e) => props.onDraftChange({ environmentId: e.target.value })}>
          {enabled.length === 0 && <option value="">No enabled environment</option>}
          {enabled.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
      </label>
      <EnvironmentStatus {...(environment === undefined ? {} : { environment })} operation={operation} credentials={props.credentials} />
      {LOCATIONS.map(({ location, field, title }) => {
        const params = operation.parameters.filter((p) => p.in === location);
        if (params.length === 0) return null;
        return (
          <fieldset key={location}>
            <legend>{title}</legend>
            {params.map((p) => (
              <ParameterRow key={p.name} param={p} value={draft[field][p.name] ?? ''} onChange={(v) => props.onParamChange(field, p.name, v)} />
            ))}
          </fieldset>
        );
      })}
      <label>
        Credential
        <select value={draft.credentialRef} disabled={props.credentials.length === 0} onChange={(e) => props.onDraftChange({ credentialRef: e.target.value })}>
          {props.credentials.length === 0 ? (
            <option value="">No server-side credentials configured</option>
          ) : (
            <>
              <option value="">None</option>
              {props.credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </>
          )}
        </select>
      </label>
      {hasBody && (
        <label>
          JSON body
          <textarea rows={6} value={draft.body} onChange={(e) => props.onDraftChange({ body: e.target.value })} />
        </label>
      )}
      {bodyError !== null && <p className="error">{bodyError}</p>}
      {missing.length > 0 && <p className="error">Missing required: {missing.join(', ')}</p>}
      <button type="button" disabled={blocked} onClick={props.onSend}>
        {props.sending ? 'Sending…' : 'Send'}
      </button>
    </section>
  );
}
