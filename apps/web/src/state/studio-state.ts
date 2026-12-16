import {
  type AiAssistResponse,
  type AiContextPreviewResponse,
  type AiStatusResponse,
  type ApiCollection,
  type ApiRequest,
  type Assertion,
  type HttpMethod,
  type TestCategory,
  type ApiOperation,
  type CollectionSummary,
  type CredentialRefSummary,
  type EnvironmentSummary,
  type ExecuteRequest,
  type ExecutionResult,
  type ExportPlaywrightResponse,
  type ExportStoredRequest,
  type ImportResponse,
  type TestCase,
  type RunListResponse,
  type TestRunDetail,
  type TestRunResult,
} from '@studio/contracts';
import type { ClientError } from '../api/studio-client.js';
import { pruneIds, selectIds, deselectIds } from './selection.js';
import { authReducer, initialAuthState, type AuthAction, type AuthState } from './auth-state.js';
import { initialSuiteState, suiteReducer, toRefs, type SuiteAction, type SuiteState } from './suite-state.js';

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

export type RunState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'result'; run: TestRunDetail }
  | { kind: 'error'; error: ClientError };

export type ExportState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'result'; response: ExportPlaywrightResponse }
  | { kind: 'error'; error: ClientError };

export type RunsState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; response: RunListResponse }
  | { kind: 'error'; error: ClientError };

export type ReportGroupBy = 'none' | 'operation' | 'method' | 'tag' | 'category' | 'origin';

export type AiStatusState = { kind: 'loading' } | { kind: 'ok'; status: AiStatusResponse } | { kind: 'error'; error: ClientError };

export type AiPreviewState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'result'; result: AiContextPreviewResponse }
  | { kind: 'error'; error: ClientError };

export type AiAssistState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'result'; result: AiAssistResponse }
  | { kind: 'error'; error: ClientError };

export interface AiState {
  status: AiStatusState;
  preview: AiPreviewState;
  assist: AiAssistState;
  /** Which result "What is sent" shows: the one that finished last, so it never shows a stale context. */
  contextFrom: 'preview' | 'assist';
  /** Proposals already added to the stored suite as review-required cases. */
  adoptedProposalIds: string[];
}

export const ALL_TEST_CATEGORIES: readonly TestCategory[] = ['positive', 'negative', 'boundary', 'pairwise'];

export type StudioView = 'overview' | 'collections' | 'client' | 'designer' | 'runner' | 'reports' | 'export' | 'ai' | 'security';
export type RequestTab = 'path' | 'query' | 'headers' | 'auth' | 'body';
export type ResponseTab = 'pretty' | 'raw' | 'headers';
export type ResultFilter = 'all' | 'passed' | 'failed' | 'error' | 'skipped' | 'blocked';

/** Lives in the reducer because switching views unmounts the components. `requestTab` undefined means "auto". */
export interface StudioUi {
  view: StudioView;
  requestTab?: RequestTab;
  responseTab: ResponseTab;
  resultFilter: ResultFilter;
  reportGroupBy: ReportGroupBy;
}

export interface OperationSelection {
  collectionId: string | undefined;
  ids: string[];
  pruned: number;
}

export interface StudioState {
  ui: StudioUi;
  environments: EnvironmentSummary[];
  credentials: CredentialRefSummary[];
  auth: AuthState;
  /** The environment the designer, runner and auth indicators use; set from the defaults, then by the user. */
  workEnvironmentId: string;
  collections: CollectionSummary[];
  activeCollection?: ApiCollection;
  selectedOperationId?: string;
  draft?: RequestDraft;
  importMode: ImportMode;
  importUrl: string;
  importStatus: ImportStatus;
  execution: ExecutionState;
  filter: string;
  /** Operations ticked for bulk actions; independent of the active operation, scoped to one collection. */
  operationSelection: OperationSelection;
  /** Methods the Explorer is narrowed to; empty means all. */
  methodFilter: HttpMethod[];
  /** Token of the import or collection-open in flight; results carrying another token are stale and dropped. */
  loadToken: number;
  /** Token of the execution in flight; 0 when none (selection changes invalidate it). */
  executeToken: number;
  /** Stored test cases of the open collection and their backend-derived eligibility. */
  suite: SuiteState;
  /** The CH-07 demo (legacy inline run, no stored cases). */
  legacyDemo: { includeIntentionalFailure: boolean };
  run: RunState;
  /** Stored run history of the server (in memory there). */
  runs: RunsState;
  /** Token of the run in flight; 0 when none. */
  runToken: number;
  /** The Playwright export of the current selection; stale, so reset, as soon as the selection changes. */
  exportState: ExportState;
  /** Token of the export in flight; 0 when none. */
  exportToken: number;
  ai: AiState;
  /** Token of the AI preview or assist in flight; 0 when none (selection changes invalidate it). */
  aiToken: number;
}

export const initialStudioState: StudioState = {
  ui: { view: 'overview', responseTab: 'pretty', resultFilter: 'all', reportGroupBy: 'none' },
  environments: [],
  credentials: [],
  auth: initialAuthState,
  workEnvironmentId: '',
  collections: [],
  importMode: 'swagger-ui-url',
  importUrl: '',
  importStatus: { kind: 'idle' },
  execution: { kind: 'idle' },
  filter: '',
  operationSelection: { collectionId: undefined, ids: [], pruned: 0 },
  methodFilter: [],
  loadToken: 0,
  executeToken: 0,
  suite: initialSuiteState,
  legacyDemo: { includeIntentionalFailure: false },
  run: { kind: 'idle' },
  runs: { kind: 'idle' },
  runToken: 0,
  exportState: { kind: 'idle' },
  exportToken: 0,
  ai: { status: { kind: 'loading' }, preview: { kind: 'idle' }, assist: { kind: 'idle' }, contextFrom: 'preview', adoptedProposalIds: [] },
  aiToken: 0,
};

export type StudioAction =
  | { type: 'view-changed'; view: StudioView }
  | { type: 'request-tab-changed'; tab: RequestTab }
  | { type: 'response-tab-changed'; tab: ResponseTab }
  | { type: 'result-filter-changed'; filter: ResultFilter }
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
  | { type: 'operations-toggled'; ids: string[]; selected: boolean }
  | { type: 'operation-selection-cleared' }
  | { type: 'method-filter-toggled'; method: HttpMethod }
  | { type: 'execute-started'; token: number }
  | { type: 'execute-succeeded'; token: number; result: ExecutionResult }
  | { type: 'execute-failed'; token: number; error: ClientError }
  | { type: 'intentional-failure-toggled' }
  | { type: 'run-started'; token: number }
  | { type: 'run-succeeded'; token: number; run: TestRunDetail }
  | { type: 'run-failed'; token: number; error: ClientError }
  | { type: 'export-started'; token: number }
  | { type: 'export-succeeded'; token: number; response: ExportPlaywrightResponse }
  | { type: 'export-failed'; token: number; error: ClientError }
  | { type: 'ai-status-loaded'; status: AiStatusResponse }
  | { type: 'ai-status-failed'; error: ClientError }
  | { type: 'ai-preview-started'; token: number }
  | { type: 'ai-preview-succeeded'; token: number; response: AiContextPreviewResponse }
  | { type: 'ai-preview-failed'; token: number; error: ClientError }
  | { type: 'ai-assist-started'; token: number }
  | { type: 'ai-assist-succeeded'; token: number; response: AiAssistResponse }
  | { type: 'ai-assist-failed'; token: number; error: ClientError }
  | { type: 'ai-proposal-adopted'; proposalId: string }
  | { type: 'runs-loaded'; response: RunListResponse }
  | { type: 'runs-failed'; error: ClientError }
  | { type: 'report-group-changed'; groupBy: ReportGroupBy }
  | { type: 'history-run-opened'; run: TestRunDetail }
  | { type: 'work-environment-changed'; environmentId: string }
  | AuthAction
  | SuiteAction;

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
export function toExecuteRequest(draft: RequestDraft, collectionId: string, operationId: string, options: { confirmStateChange?: boolean } = {}): ExecuteRequest {
  return {
    collectionId,
    operationId,
    environmentId: draft.environmentId,
    pathParams: compact(draft.pathParams),
    queryParams: compact(draft.queryParams),
    headers: compact(draft.headers),
    ...(draft.body.trim() === '' ? {} : { body: JSON.parse(draft.body) as unknown }),
    ...(draft.credentialRef === '' ? {} : { credentialRef: draft.credentialRef }),
    ...(options.confirmStateChange === true ? { confirmStateChange: true } : {}),
  };
}

/** `2/3 (66.7%)`, or an explicit n/a when there is no executed verdict to divide by. */
export function formatRatio(numerator: number, denominator: number, value: number | null): string {
  return value === null ? 'n/a (0 executed verdicts)' : `${numerator}/${denominator} (${(value * 100).toFixed(1)}%)`;
}

/** One line for the preview table, e.g. `GET /api/stations?page_size=101`. */
export function requestSummary(operation: ApiOperation, req: ApiRequest): string {
  const path = operation.path.replace(/\{([^}]+)\}/g, (token, name: string) => {
    const value = req.pathParams[name] ?? '';
    return value === '' ? token : value;
  });
  const query = Object.entries(req.queryParams).map(([k, v]) => `${k}=${v}`);
  return `${operation.method} ${path}${query.length === 0 ? '' : `?${query.join('&')}`}`;
}

export function assertionSummary(a: Assertion): string {
  switch (a.type) {
    case 'status':
      return `status ${a.expected}`;
    case 'schema':
      return `schema (${a.dialect ?? 'no dialect'})`;
    case 'json-exists':
      return `exists ${a.path}`;
    case 'json-equals':
      return `${a.path} = ${JSON.stringify(a.expected) ?? 'undefined'}`;
  }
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

/** Text filter plus method filter, in collection order. */
export function visibleOperations(state: StudioState): ApiOperation[] {
  if (state.activeCollection === undefined) return [];
  const shown = new Set(groupOperations(state.activeCollection, state.filter).flatMap((g) => g.operations.map((o) => o.id)));
  return state.activeCollection.operations.filter((o) => shown.has(o.id) && (state.methodFilter.length === 0 || state.methodFilter.includes(o.method)));
}

/** Every operation id of the open collection, regardless of filters. */
export function operationScopeIds(state: StudioState): string[] {
  return state.activeCollection?.operations.map((o) => o.id) ?? [];
}

/** Same collection: drop ids that no longer exist and count them. Another collection: start empty. */
function reconcileSelection(prev: OperationSelection, collection: ApiCollection): OperationSelection {
  if (prev.collectionId !== collection.id) return { collectionId: collection.id, ids: [], pruned: 0 };
  const { kept, pruned } = pruneIds(prev.ids, new Set(collection.operations.map((o) => o.id)));
  return { collectionId: collection.id, ids: kept, pruned };
}

export function selectedOperation(state: StudioState): ApiOperation | undefined {
  return state.activeCollection?.operations.find((o) => o.id === state.selectedOperationId);
}

/** The export and the CH-07 demo flag belong to one selection and go with it. */
const noExport = (): Pick<StudioState, 'exportState' | 'exportToken'> => ({ exportState: { kind: 'idle' }, exportToken: 0 });
const noCaseSelection = (state: StudioState): Pick<StudioState, 'legacyDemo' | 'exportState' | 'exportToken' | 'ai'> => ({
  legacyDemo: { includeIntentionalFailure: false },
  ...noExport(),
  ai: { ...state.ai, adoptedProposalIds: [] },
});

/** A preview or assist belongs to the operation and environment it was requested for; the mode status does not. */
const noAiResults = (state: StudioState): Pick<StudioState, 'ai' | 'aiToken'> => ({
  ai: { status: state.ai.status, preview: { kind: 'idle' }, assist: { kind: 'idle' }, contextFrom: 'preview', adoptedProposalIds: [] },
  aiToken: 0,
});

function withoutSelection(state: StudioState): StudioState {
  const next = { ...state };
  delete next.selectedOperationId;
  delete next.draft;
  return next;
}

function baseReducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case 'view-changed':
      return { ...state, ui: { ...state.ui, view: action.view } };
    case 'request-tab-changed':
      return { ...state, ui: { ...state.ui, requestTab: action.tab } };
    case 'response-tab-changed':
      return { ...state, ui: { ...state.ui, responseTab: action.tab } };
    case 'result-filter-changed':
      return { ...state, ui: { ...state.ui, resultFilter: action.filter } };
    case 'environments-loaded': {
      const stillEnabled = action.environments.some((e) => e.id === state.workEnvironmentId && e.status === 'enabled');
      const fallback = action.environments.find((e) => e.status === 'enabled' && e.mode === 'offline') ?? action.environments.find((e) => e.status === 'enabled');
      const workEnvironmentId =
        state.activeCollection !== undefined ? defaultEnvironmentId(state.activeCollection, action.environments) : stillEnabled ? state.workEnvironmentId : (fallback?.id ?? '');
      return { ...state, environments: action.environments, workEnvironmentId };
    }
    case 'work-environment-changed':
      // The scope reset clears the selections; anything computed for the previous environment (the export) goes.
      return { ...state, ...noExport(), workEnvironmentId: action.environmentId };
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
        ...noCaseSelection(state),
        ...noAiResults(state),
        executeToken: 0,
        run: { kind: 'idle' },
        runToken: 0,
        activeCollection: collection,
        operationSelection: reconcileSelection(state.operationSelection, collection),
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
        methodFilter: [],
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
      return {
        ...withoutSelection(state),
        ...noCaseSelection(state),
        ...noAiResults(state),
        executeToken: 0,
        run: { kind: 'idle' },
        runToken: 0,
        activeCollection: action.collection,
        operationSelection: reconcileSelection(state.operationSelection, action.collection),
        execution: { kind: 'idle' },
        filter: '',
        methodFilter: [],
        importStatus: state.importStatus.kind === 'error' ? { kind: 'idle' } : state.importStatus,
      };
    }
    case 'operation-selected': {
      const op = state.activeCollection?.operations.find((o) => o.id === action.operationId);
      if (state.activeCollection === undefined || op === undefined) return state;
      const ui = { ...state.ui };
      delete ui.requestTab;
      return {
        ...state,
        ui,
        selectedOperationId: op.id,
        draft: draftFromOperation(op, defaultEnvironmentId(state.activeCollection, state.environments)),
        execution: { kind: 'idle' },
        executeToken: 0,
        ...noCaseSelection(state),
        ...noAiResults(state),
      };
    }
    case 'draft-changed': {
      if (state.draft === undefined) return state;
      const next = { ...state, draft: { ...state.draft, ...action.patch } };
      const environmentChanged = action.patch.environmentId !== undefined && action.patch.environmentId !== state.draft.environmentId;
      return environmentChanged ? { ...next, ...noCaseSelection(state), ...noAiResults(state) } : next;
    }
    case 'param-changed':
      return state.draft === undefined
        ? state
        : { ...state, draft: { ...state.draft, [action.location]: { ...state.draft[action.location], [action.name]: action.value } } };
    case 'filter-changed':
      return { ...state, filter: action.filter };
    case 'operations-toggled': {
      const valid = new Set(operationScopeIds(state));
      const ids = action.ids.filter((id) => valid.has(id));
      const current = state.operationSelection.ids;
      return {
        ...state,
        operationSelection: {
          collectionId: state.activeCollection?.id,
          ids: action.selected ? selectIds(current, ids) : deselectIds(current, ids),
          pruned: 0,
        },
      };
    }
    case 'operation-selection-cleared':
      return { ...state, operationSelection: { ...state.operationSelection, ids: [], pruned: 0 } };
    case 'method-filter-toggled':
      return {
        ...state,
        methodFilter: state.methodFilter.includes(action.method) ? state.methodFilter.filter((m) => m !== action.method) : [...state.methodFilter, action.method],
      };
    case 'execute-started':
      return { ...state, ui: { ...state.ui, responseTab: 'pretty' }, executeToken: action.token, execution: { kind: 'loading' } };
    case 'execute-succeeded':
      return action.token !== state.executeToken ? state : { ...state, execution: { kind: 'result', result: action.result } };
    case 'execute-failed':
      return action.token !== state.executeToken ? state : { ...state, execution: { kind: 'error', error: action.error } };
    case 'intentional-failure-toggled':
      return { ...state, ...noExport(), legacyDemo: { includeIntentionalFailure: !state.legacyDemo.includeIntentionalFailure } };
    case 'run-started':
      return { ...state, ui: { ...state.ui, resultFilter: 'all' }, runToken: action.token, run: { kind: 'loading' } };
    case 'run-succeeded':
      return action.token !== state.runToken ? state : { ...state, run: { kind: 'result', run: action.run } };
    case 'run-failed':
      return action.token !== state.runToken ? state : { ...state, run: { kind: 'error', error: action.error } };
    case 'export-started':
      return { ...state, exportToken: action.token, exportState: { kind: 'loading' } };
    case 'export-succeeded':
      return action.token !== state.exportToken ? state : { ...state, exportState: { kind: 'result', response: action.response } };
    case 'export-failed':
      return action.token !== state.exportToken ? state : { ...state, exportState: { kind: 'error', error: action.error } };
    case 'ai-status-loaded':
      return { ...state, ai: { ...state.ai, status: { kind: 'ok', status: action.status } } };
    case 'ai-status-failed':
      return { ...state, ai: { ...state.ai, status: { kind: 'error', error: action.error } } };
    // One token for both requests: starting one drops the other's result, so it must not be left spinning.
    case 'ai-preview-started':
      return { ...state, aiToken: action.token, ai: { ...state.ai, preview: { kind: 'loading' }, assist: state.ai.assist.kind === 'loading' ? { kind: 'idle' } : state.ai.assist } };
    case 'ai-preview-succeeded':
      return action.token !== state.aiToken ? state : { ...state, ai: { ...state.ai, contextFrom: 'preview', preview: { kind: 'result', result: action.response } } };
    case 'ai-preview-failed':
      return action.token !== state.aiToken ? state : { ...state, ai: { ...state.ai, preview: { kind: 'error', error: action.error } } };
    case 'ai-assist-started':
      return { ...state, aiToken: action.token, ai: { ...state.ai, assist: { kind: 'loading' }, preview: state.ai.preview.kind === 'loading' ? { kind: 'idle' } : state.ai.preview } };
    case 'ai-assist-succeeded':
      return action.token !== state.aiToken ? state : { ...state, ai: { ...state.ai, contextFrom: 'assist', assist: { kind: 'result', result: action.response } } };
    case 'ai-assist-failed':
      return action.token !== state.aiToken ? state : { ...state, ai: { ...state.ai, assist: { kind: 'error', error: action.error } } };
    case 'auth-profiles-loaded':
    case 'auth-profile-selected':
    case 'auth-action-started':
    case 'auth-status-updated':
    case 'auth-action-failed':
    case 'operation-auth-started':
    case 'operation-auth-loaded':
    case 'operation-auth-failed':
      return { ...state, auth: authReducer(state.auth, action) };
    case 'cases-load-started':
    case 'cases-loaded':
    case 'cases-load-failed':
    case 'eligibility-started':
    case 'eligibility-loaded':
    case 'eligibility-failed':
    case 'case-filter-changed':
    case 'cases-toggled':
    case 'case-selection-cleared':
    case 'operation-group-collapsed':
    case 'suite-notice':
    case 'case-form-opened':
    case 'case-form-changed':
    case 'case-form-validated':
    case 'case-form-save-started':
    case 'case-form-save-failed':
    case 'case-form-closed':
    case 'generation-dialog-toggled':
    case 'generation-form-changed':
    case 'generation-started':
    case 'generation-succeeded':
    case 'generation-failed':
    case 'preflight-started':
    case 'preflight-loaded':
    case 'preflight-failed':
    case 'state-change-confirmed':
    case 'state-change-confirm-all':
    case 'preflight-closed':
    case 'batch-advanced':
      return { ...state, suite: suiteReducer(state.suite, action) };
    case 'ai-proposal-adopted': {
      const known = state.ai.assist.kind === 'result' && state.ai.assist.result.proposedTests.some((p) => p.id === action.proposalId);
      if (!known || state.ai.adoptedProposalIds.includes(action.proposalId)) return state;
      return { ...state, ai: { ...state.ai, adoptedProposalIds: [...state.ai.adoptedProposalIds, action.proposalId] } };
    }
    case 'runs-loaded':
      return { ...state, runs: { kind: 'ok', response: action.response } };
    case 'runs-failed':
      return { ...state, runs: { kind: 'error', error: action.error } };
    case 'report-group-changed':
      return { ...state, ui: { ...state.ui, reportGroupBy: action.groupBy } };
    case 'history-run-opened':
      // A stored snapshot replaces the shown run; a run still in flight is dropped by its token.
      return { ...state, ui: { ...state.ui, resultFilter: 'all' }, runToken: 0, run: { kind: 'result', run: action.run } };
  }
}

/** The suite is scoped to (collection, work environment): a change of either drops the loaded cases and the selection, and App reloads. */
export function studioReducer(state: StudioState, action: StudioAction): StudioState {
  const next = baseReducer(state, action);
  const scopeChanged = next.activeCollection?.id !== state.activeCollection?.id || next.workEnvironmentId !== state.workEnvironmentId;
  const scoped = scopeChanged ? { ...next, suite: initialSuiteState } : next;
  const sameSelection = scoped.suite.selectedCaseIds.length === state.suite.selectedCaseIds.length && scoped.suite.selectedCaseIds.every((id, i) => id === state.suite.selectedCaseIds[i]);
  // The export belongs to one selection of stored cases: a different selection makes it stale.
  return sameSelection ? scoped : { ...scoped, ...noExport() };
}

/** The first non-empty request section, in the order a user fills them. */
export function defaultRequestTab(op: ApiOperation): RequestTab {
  const has = (location: 'path' | 'query' | 'header'): boolean => op.parameters.some((p) => p.in === location);
  if (has('path')) return 'path';
  if (has('query')) return 'query';
  if (has('header')) return 'headers';
  if (jsonBodyMedia(op) !== undefined) return 'body';
  return op.requiresAuth ? 'auth' : 'path';
}

/** `skipped` keeps including blocked results, as the contract counts them; `blocked` is the subset. */
export function filterResults(results: readonly TestRunResult[], filter: ResultFilter): TestRunResult[] {
  if (filter === 'blocked') return results.filter((r) => r.skipReason === 'blocked');
  return results.filter((r) => filter === 'all' || r.verdict === filter);
}

export const MAX_EXPORT_CASES = 20;

/** The selected stored cases as `{id, revision}` refs; undefined without a collection, an environment or a selection. */
export function toStoredExportRequest(state: StudioState): ExportStoredRequest | undefined {
  const refs = toRefs(state.suite, state.suite.selectedCaseIds);
  if (state.activeCollection === undefined || state.workEnvironmentId === '' || refs.length === 0) return undefined;
  return { collectionId: state.activeCollection.id, environmentId: state.workEnvironmentId, refs };
}

/** Non-skipped results of a category. Undefined when there is no run, or the run never touched `operationId`. */
export function countExecuted(run: RunState, category: TestCategory, operationId?: string): number | undefined {
  if (run.kind !== 'result') return undefined;
  const results = run.run.results.filter((r) => operationId === undefined || r.operationId === operationId);
  if (operationId !== undefined && results.length === 0) return undefined;
  return results.filter((r) => r.category === category && r.verdict !== 'skipped').length;
}

export const CATEGORY_LABEL: Record<TestCategory, string> = { positive: 'Positive', negative: 'Negative', boundary: 'Boundary', pairwise: 'Pairwise' };

const MAX_TITLE = 80;

/** A readable name from the server rationale: its first sentence or clause. */
export function caseTitle(tc: TestCase): string {
  const first = tc.rationale.trim().split(/;|[.!?](?:\s|$)/)[0]?.trim() ?? '';
  if (first === '') return `${CATEGORY_LABEL[tc.category]} case`;
  return first.length <= MAX_TITLE ? first : `${first.slice(0, MAX_TITLE - 1)}…`;
}

/** The environment generation, preflight and runs use; it follows the collection's default, not the Request Builder's draft. */
export function workEnvironment(state: StudioState): EnvironmentSummary | undefined {
  return state.environments.find((e) => e.id === state.workEnvironmentId);
}

export function activeEnvironment(state: StudioState): EnvironmentSummary | undefined {
  return state.environments.find((e) => e.id === state.draft?.environmentId);
}
