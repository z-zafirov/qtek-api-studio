import type {
  ApiCollection,
  ApiOperation,
  CollectionSummary,
  CredentialRefSummary,
  EnvironmentSummary,
  ExecuteRequest,
  ExecutionResult,
  ImportResponse,
} from '@studio/contracts';
import type { ClientError } from '../api/studio-client.js';

export type ImportMode = 'swagger-ui-url' | 'spec-url' | 'file';

export interface RequestDraft {
  environmentId: string;
  pathParams: Record<string, string>;
  queryParams: Record<string, string>;
  headers: Record<string, string>;
  body: string;
  credentialRef: string;
}

export type ImportStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; title: string; version: string; operationCount: number; dataClass: string; warnings: string[] }
  | { kind: 'error'; error: ClientError };

export type ExecutionState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'result'; result: ExecutionResult }
  | { kind: 'error'; error: ClientError };

export interface StudioState {
  environments: EnvironmentSummary[];
  credentials: CredentialRefSummary[];
  collections: CollectionSummary[];
  activeCollection?: ApiCollection;
  selectedOperationId?: string;
  draft?: RequestDraft;
  importMode: ImportMode;
  importUrl: string;
  importStatus: ImportStatus;
  execution: ExecutionState;
  filter: string;
  /** Token of the import or collection-open in flight; results carrying another token are stale and dropped. */
  loadToken: number;
  /** Token of the execution in flight; 0 when none (selection changes invalidate it). */
  executeToken: number;
}

export const initialStudioState: StudioState = {
  environments: [],
  credentials: [],
  collections: [],
  importMode: 'swagger-ui-url',
  importUrl: '',
  importStatus: { kind: 'idle' },
  execution: { kind: 'idle' },
  filter: '',
  loadToken: 0,
  executeToken: 0,
};

export type StudioAction =
  | { type: 'environments-loaded'; environments: EnvironmentSummary[] }
  | { type: 'credentials-loaded'; credentials: CredentialRefSummary[] }
  | { type: 'collections-loaded'; collections: CollectionSummary[] }
  | { type: 'set-import-mode'; mode: ImportMode }
  | { type: 'set-import-url'; url: string }
  | { type: 'import-started'; token: number }
  | { type: 'import-succeeded'; token: number; response: ImportResponse }
  | { type: 'import-failed'; token: number; error: ClientError }
  | { type: 'collection-open-started'; token: number }
  | { type: 'collection-opened'; token: number; collection: ApiCollection }
  | { type: 'operation-selected'; operationId: string }
  | { type: 'draft-changed'; patch: Partial<RequestDraft> }
  | { type: 'param-changed'; location: 'pathParams' | 'queryParams' | 'headers'; name: string; value: string }
  | { type: 'filter-changed'; filter: string }
  | { type: 'execute-started'; token: number }
  | { type: 'execute-succeeded'; token: number; result: ExecutionResult }
  | { type: 'execute-failed'; token: number; error: ClientError };

const enabledEnvironments = (environments: readonly EnvironmentSummary[]): EnvironmentSummary[] =>
  environments.filter((e) => e.status === 'enabled');

/** Synthetic and local-file collections default to the offline fallback; live ones to the first enabled live environment. */
export function defaultEnvironmentId(collection: ApiCollection, environments: readonly EnvironmentSummary[]): string {
  const enabled = enabledEnvironments(environments);
  const fallback = enabled.find((e) => e.mode === 'offline');
  const live = enabled.find((e) => e.mode === 'live');
  const preferred = collection.provenance.dataClass === 'live' ? (live ?? fallback) : (fallback ?? live);
  return preferred?.id ?? '';
}

interface ExampleSource {
  example?: unknown;
  examples?: Record<string, unknown> | undefined;
  schema?: unknown;
}

function exampleOf(p: ExampleSource): unknown {
  if (p.example !== undefined) return p.example;
  const first = Object.values(p.examples ?? {})[0];
  if (typeof first === 'object' && first !== null && 'value' in first) return (first as { value: unknown }).value;
  if (first !== undefined) return first;
  if (typeof p.schema === 'object' && p.schema !== null && 'default' in p.schema) return (p.schema as { default: unknown }).default;
  return undefined;
}

const asText = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function jsonBodyMedia(op: ApiOperation): ExampleSource | undefined {
  const entry = Object.entries(op.requestSchema?.content ?? {}).find(([type]) => /json/i.test(type));
  return entry?.[1];
}

export function draftFromOperation(op: ApiOperation, environmentId: string): RequestDraft {
  const draft: RequestDraft = { environmentId, pathParams: {}, queryParams: {}, headers: {}, body: '', credentialRef: '' };
  for (const p of op.parameters) {
    const value = asText(exampleOf(p));
    if (p.in === 'path') draft.pathParams[p.name] = value;
    else if (p.in === 'query') draft.queryParams[p.name] = value;
    else if (p.in === 'header') draft.headers[p.name] = value;
  }
  const media = jsonBodyMedia(op);
  const example = media === undefined ? undefined : exampleOf(media);
  if (example !== undefined) draft.body = JSON.stringify(example, null, 2);
  return draft;
}

export function missingRequired(op: ApiOperation, draft: RequestDraft): string[] {
  const missing: string[] = [];
  for (const p of op.parameters) {
    const bag = p.in === 'path' ? draft.pathParams : p.in === 'query' ? draft.queryParams : p.in === 'header' ? draft.headers : undefined;
    if (p.required && bag !== undefined && (bag[p.name] ?? '').trim() === '') missing.push(p.name);
  }
  if (op.requestSchema?.required === true && jsonBodyMedia(op) !== undefined && draft.body.trim() === '') missing.push('body');
  return missing;
}

export function bodyJsonError(draft: RequestDraft): string | null {
  if (draft.body.trim() === '') return null;
  try {
    JSON.parse(draft.body);
    return null;
  } catch {
    return 'Body is not valid JSON';
  }
}

const compact = (bag: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(bag).filter(([, v]) => v.trim() !== ''));

/** Drops empty values. The body must already be valid JSON (see bodyJsonError). */
export function toExecuteRequest(draft: RequestDraft, collectionId: string, operationId: string): ExecuteRequest {
  return {
    collectionId,
    operationId,
    environmentId: draft.environmentId,
    pathParams: compact(draft.pathParams),
    queryParams: compact(draft.queryParams),
    headers: compact(draft.headers),
    ...(draft.body.trim() === '' ? {} : { body: JSON.parse(draft.body) as unknown }),
    ...(draft.credentialRef === '' ? {} : { credentialRef: draft.credentialRef }),
  };
}

export function groupOperations(collection: ApiCollection, filter: string): { tag: string; operations: ApiOperation[] }[] {
  const needle = filter.trim().toLowerCase();
  const matches = (op: ApiOperation): boolean =>
    needle === '' || [op.path, op.summary ?? '', op.id].some((s) => s.toLowerCase().includes(needle));
  const groups = new Map<string, ApiOperation[]>();
  for (const op of collection.operations.filter(matches)) {
    const tag = op.tags[0] ?? 'default';
    groups.set(tag, [...(groups.get(tag) ?? []), op]);
  }
  return [...groups].map(([tag, operations]) => ({ tag, operations }));
}

export function selectedOperation(state: StudioState): ApiOperation | undefined {
  return state.activeCollection?.operations.find((o) => o.id === state.selectedOperationId);
}

function withoutSelection(state: StudioState): StudioState {
  const next = { ...state };
  delete next.selectedOperationId;
  delete next.draft;
  return next;
}

export function studioReducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case 'environments-loaded':
      return { ...state, environments: action.environments };
    case 'credentials-loaded':
      return { ...state, credentials: action.credentials };
    case 'collections-loaded':
      return {
        ...state,
        collections: [...action.collections, ...state.collections.filter((c) => !action.collections.some((l) => l.id === c.id))],
      };
    case 'set-import-mode':
      return { ...state, importMode: action.mode, importStatus: { kind: 'idle' } };
    case 'set-import-url':
      return { ...state, importUrl: action.url };
    case 'import-started':
      return { ...state, loadToken: action.token, importStatus: { kind: 'loading' } };
    case 'collection-open-started':
      // A superseded import's result is dropped by token, so a spinner left behind would never clear.
      return {
        ...state,
        loadToken: action.token,
        importStatus: state.importStatus.kind === 'loading' ? { kind: 'idle' } : state.importStatus,
      };
    case 'import-succeeded': {
      if (action.token !== state.loadToken) return state;
      const { collection, warnings } = action.response;
      return {
        ...withoutSelection(state),
        executeToken: 0,
        activeCollection: collection,
        collections: [
          ...state.collections.filter((c) => c.id !== collection.id),
          {
            id: collection.id,
            title: collection.title,
            version: collection.version,
            openapiVersion: collection.openapiVersion,
            operationCount: collection.operations.length,
            provenance: collection.provenance,
          },
        ],
        execution: { kind: 'idle' },
        filter: '',
        importStatus: {
          kind: 'ok',
          title: collection.title,
          version: collection.version,
          operationCount: collection.operations.length,
          dataClass: collection.provenance.dataClass,
          warnings,
        },
      };
    }
    case 'import-failed':
      if (action.token !== state.loadToken) return state;
      return { ...state, importStatus: { kind: 'error', error: action.error } };
    case 'collection-opened': {
      if (action.token !== state.loadToken) return state;
      return { ...withoutSelection(state), executeToken: 0, activeCollection: action.collection, execution: { kind: 'idle' }, filter: '' };
    }
    case 'operation-selected': {
      const op = state.activeCollection?.operations.find((o) => o.id === action.operationId);
      if (state.activeCollection === undefined || op === undefined) return state;
      return {
        ...state,
        selectedOperationId: op.id,
        draft: draftFromOperation(op, defaultEnvironmentId(state.activeCollection, state.environments)),
        execution: { kind: 'idle' },
        executeToken: 0,
      };
    }
    case 'draft-changed':
      return state.draft === undefined ? state : { ...state, draft: { ...state.draft, ...action.patch } };
    case 'param-changed':
      return state.draft === undefined
        ? state
        : { ...state, draft: { ...state.draft, [action.location]: { ...state.draft[action.location], [action.name]: action.value } } };
    case 'filter-changed':
      return { ...state, filter: action.filter };
    case 'execute-started':
      return { ...state, executeToken: action.token, execution: { kind: 'loading' } };
    case 'execute-succeeded':
      return action.token !== state.executeToken ? state : { ...state, execution: { kind: 'result', result: action.result } };
    case 'execute-failed':
      return action.token !== state.executeToken ? state : { ...state, execution: { kind: 'error', error: action.error } };
  }
}
