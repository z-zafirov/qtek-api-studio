import type { ApiOperation, CredentialRefSummary, OperationAuthCheck, EnvironmentSummary, ParameterDefinition } from '@studio/contracts';
import { paramSchemaInfo } from '../state/param-schema.js';
import { bodyJsonError, defaultRequestTab, jsonBodyMedia, missingRequired, type RequestDraft, type RequestTab } from '../state/studio-state.js';
import { authNotice, EnvironmentStatus } from './EnvironmentStatus.js';
import { OperationAuthBadges } from './OperationAuthBadges.js';
import { Card } from './ui/Card.js';
import { MethodBadge } from './ui/MethodBadge.js';
import { TabPanel, Tabs } from './ui/Tabs.js';

export interface RequestBuilderProps {
  operation?: ApiOperation;
  draft?: RequestDraft;
  environments: EnvironmentSummary[];
  credentials: CredentialRefSummary[];
  sending: boolean;
  requestTab?: RequestTab;
  onRequestTabChange: (tab: RequestTab) => void;
  onDraftChange: (patch: Partial<RequestDraft>) => void;
  onParamChange: (location: 'pathParams' | 'queryParams' | 'headers', name: string, value: string) => void;
  /** The selected profile's check for this operation, from the backend. */
  authCheck?: OperationAuthCheck;
  onSend: () => void;
  /** Called instead of `onSend` for a state-changing method; the caller asks the user first. */
  onConfirmUnsafe: () => void;
}

const SAFE_METHODS: readonly string[] = ['GET', 'HEAD', 'OPTIONS'];
const SOURCE_LABEL = { operation: 'from operation', global: 'global', none: 'explicit anonymous' } as const;

const LOCATIONS = [
  { tab: 'path', location: 'path', field: 'pathParams', title: 'Path', empty: 'No path parameters.' },
  { tab: 'query', location: 'query', field: 'queryParams', title: 'Query', empty: 'No query parameters.' },
  { tab: 'headers', location: 'header', field: 'headers', title: 'Headers', empty: 'No header parameters.' },
] as const;

function ParameterRow(props: { param: ParameterDefinition; id: string; value: string; onChange: (value: string) => void }) {
  const { param, id } = props;
  const info = paramSchemaInfo(param.schema);
  const descriptionId = `${id}-description`;
  const listId = `${id}-options`;
  const type = [info.type, info.format].filter((v) => v !== undefined).join(' / ');
  // Suggestions only: never a select or a numeric input, so invalid test values can still be typed.
  const suggestions = info.enumValues ?? (info.defaultValue === undefined ? undefined : [info.defaultValue]);
  return (
    <div className="param-grid-row" role="row">
      <div role="cell">
        <label className="param-name" htmlFor={id}>
          {param.name}
        </label>
        {param.required && <span className="required">required</span>}
        <span className="param-in">{param.in}</span>
      </div>
      <div role="cell">{type === '' ? '—' : type}</div>
      <div role="cell" id={descriptionId}>
        {param.description}
        {info.enumValues !== undefined && <span className="hint">Enum: {info.enumValues.join(' | ')}</span>}
        {info.defaultValue !== undefined && <span className="hint">Default: {info.defaultValue}</span>}
      </div>
      <div role="cell">
        <input
          id={id}
          type="text"
          aria-describedby={descriptionId}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          disabled={!param.serialization.supported}
          {...(suggestions === undefined ? {} : { list: listId })}
        />
        {suggestions !== undefined && (
          <datalist id={listId}>
            {suggestions.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        )}
        {!param.serialization.supported && <span className="muted">Unsupported serialization ({param.serialization.style})</span>}
      </div>
    </div>
  );
}

export function RequestBuilder(props: RequestBuilderProps) {
  const { operation, draft } = props;
  const enabled = props.environments.filter((e) => e.status === 'enabled');
  if (operation === undefined || draft === undefined) {
    return (
      <Card title="Request" className="builder">
        <p>Select an operation to build a request.</p>
      </Card>
    );
  }
  const missing = missingRequired(operation, draft);
  const bodyError = bodyJsonError(draft);
  const environment = props.environments.find((e) => e.id === draft.environmentId);
  const hasBody = jsonBodyMedia(operation) !== undefined;
  const blocked = missing.length > 0 || bodyError !== null || draft.environmentId === '' || props.sending;
  const active = props.requestTab ?? defaultRequestTab(operation);
  const inLocation = (location: 'path' | 'query' | 'header') => operation.parameters.filter((p) => p.in === location);
  const tabs: { id: RequestTab; label: string; count: number }[] = [
    ...LOCATIONS.map((l) => ({ id: l.tab, label: l.title, count: inLocation(l.location).length })),
    { id: 'auth', label: 'Auth', count: operation.requiresAuth ? 1 : 0 },
    { id: 'body', label: 'Body', count: hasBody ? 1 : 0 },
  ];
  return (
    <Card title="Request" className="builder">
      {bodyError !== null && <p className="error">{bodyError}</p>}
      {missing.length > 0 && <p className="error">Missing required: {missing.join(', ')}</p>}
      <div className="request-toolbar">
        <div className="request-line">
          <MethodBadge method={operation.method} /> <code>{operation.path}</code>
        </div>
        <div className="field">
          <label htmlFor="request-environment">Environment</label>
          <select id="request-environment" value={draft.environmentId} onChange={(e) => props.onDraftChange({ environmentId: e.target.value })}>
            {enabled.length === 0 && <option value="">No enabled environment</option>}
            {enabled.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="request-credential">Credential</label>
          <select id="request-credential" value={draft.credentialRef} disabled={props.credentials.length === 0} onChange={(e) => props.onDraftChange({ credentialRef: e.target.value })}>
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
        </div>
        <button type="button" disabled={blocked} onClick={SAFE_METHODS.includes(operation.method) ? props.onSend : props.onConfirmUnsafe}>
          {props.sending ? 'Sending…' : 'Send'}
        </button>
      </div>
      <EnvironmentStatus {...(environment === undefined ? {} : { environment })} operation={operation} credentials={props.credentials} />
      <Tabs label="Request sections" idPrefix="request" tabs={tabs} active={active} onChange={props.onRequestTabChange} />
      {LOCATIONS.map(({ tab, location, field, empty }) => {
        const params = inLocation(location);
        return (
          <TabPanel key={tab} id={tab} idPrefix="request" active={active === tab}>
            {params.length === 0 ? (
              <p className="muted">{empty}</p>
            ) : (
              <div className="param-table" role="table" aria-label={`${location} parameters`}>
                <div className="param-grid-row param-head" role="row">
                  {['Name', 'Type', 'Description', 'Value'].map((h) => (
                    <div key={h} role="columnheader">
                      {h}
                    </div>
                  ))}
                </div>
                {params.map((p, index) => (
                  <ParameterRow
                    key={p.name}
                    id={`param-${location}-${index}-${p.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`}
                    param={p}
                    value={draft[field][p.name] ?? ''}
                    onChange={(v) => props.onParamChange(field, p.name, v)}
                  />
                ))}
              </div>
            )}
          </TabPanel>
        );
      })}
      <TabPanel id="auth" idPrefix="request" active={active === 'auth'}>
        <p>{operation.requiresAuth ? authNotice(operation, props.credentials) : 'This operation declares no authentication.'}</p>
        {operation.security.length > 0 && (
          <p>
            Requires:{' '}
            {operation.security.map((r) => (r.schemes.length === 0 ? 'anonymous' : r.schemes.map((s) => s.name).join(' AND '))).join(' OR ')}
          </p>
        )}
        <p className="muted">Source: {SOURCE_LABEL[operation.securitySource]}</p>
        <OperationAuthBadges operation={operation} {...(props.authCheck === undefined ? {} : { check: props.authCheck })} />
      </TabPanel>
      <TabPanel id="body" idPrefix="request" active={active === 'body'}>
        {hasBody ? (
          <div className="field">
            <label htmlFor="request-body">JSON body</label>
            <textarea id="request-body" rows={8} value={draft.body} onChange={(e) => props.onDraftChange({ body: e.target.value })} />
          </div>
        ) : (
          <p className="muted">This operation declares no JSON body.</p>
        )}
      </TabPanel>
    </Card>
  );
}
