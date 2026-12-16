import {
  MAX_CASES_PER_RUN,
  type AiAssistResponse,
  type AiContextPreviewResponse,
  type AiStatusResponse,
  type ApiCollection,
  type ApiRequest,
  type Assertion,
  type GenerateTestsRequest,
  type GenerateTestsResponse,
  type TestCategory,
  type ApiOperation,
  type CollectionSummary,
  type CredentialRefSummary,
  type EnvironmentSummary,
  type ExecuteRequest,
  type ExecutionResult,
  type ExportPlaywrightRequest,
  type ExportPlaywrightResponse,
  type ImportResponse,
  type RunTestsRequest,
  type TestCase,
  type TestRunDetail,
  type TestRunResult,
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

export type DesignState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'result'; response: GenerateTestsResponse }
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
  /** Proposals the user accepted: selectable like design cases, but never reviewed until "Mark reviewed". */
  acceptedProposals: TestCase[];
}

export const ALL_TEST_CATEGORIES: readonly TestCategory[] = ['positive', 'negative', 'boundary', 'pairwise'];

export type StudioView = 'overview' | 'collections' | 'client' | 'designer' | 'runner' | 'reports' | 'export' | 'ai' | 'security';
export type RequestTab = 'path' | 'query' | 'headers' | 'auth' | 'body';
export type ResponseTab = 'pretty' | 'raw' | 'headers';
export type ResultFilter = 'all' | 'passed' | 'failed' | 'error' | 'skipped';

/** Lives in the reducer because switching views unmounts the components. `requestTab` undefined means "auto". */
export interface StudioUi {
  view: StudioView;
  requestTab?: RequestTab;
  responseTab: ResponseTab;
  resultFilter: ResultFilter;
}

export interface StudioState {
  ui: StudioUi;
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
  designCategories: TestCategory[];
  design: DesignState;
  /** Token of the test generation in flight; 0 when none (selection changes invalidate it). */
  designToken: number;
  /** Ids of the generated cases the user ticked; always empty right after a generate (nothing is auto-selected). */
  selectedCaseIds: string[];
  /** Ids of `requiresReview` cases the user accepted with "Mark reviewed". */
  reviewedCaseIds: string[];
  includeIntentionalFailure: boolean;
  run: RunState;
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
  ui: { view: 'overview', responseTab: 'pretty', resultFilter: 'all' },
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
  designCategories: [...ALL_TEST_CATEGORIES],
  design: { kind: 'idle' },
  designToken: 0,
  selectedCaseIds: [],
  reviewedCaseIds: [],
  includeIntentionalFailure: false,
  run: { kind: 'idle' },
  runToken: 0,
  exportState: { kind: 'idle' },
  exportToken: 0,
  ai: { status: { kind: 'loading' }, preview: { kind: 'idle' }, assist: { kind: 'idle' }, contextFrom: 'preview', acceptedProposals: [] },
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
  | { type: 'execute-started'; token: number }
  | { type: 'execute-succeeded'; token: number; result: ExecutionResult }
  | { type: 'execute-failed'; token: number; error: ClientError }
  | { type: 'design-category-toggled'; category: TestCategory }
  | { type: 'design-started'; token: number }
  | { type: 'design-succeeded'; token: number; response: GenerateTestsResponse }
  | { type: 'design-failed'; token: number; error: ClientError }
  | { type: 'case-toggled'; caseId: string }
  | { type: 'case-reviewed'; caseId: string }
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
  | { type: 'ai-proposal-accepted'; caseId: string };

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

/** Undefined until a collection, an operation, an environment and at least one category are chosen. */
export function toGenerateRequest(state: StudioState): GenerateTestsRequest | undefined {
  const environmentId = state.draft?.environmentId ?? '';
  if (state.activeCollection === undefined || state.selectedOperationId === undefined || environmentId === '' || state.designCategories.length === 0) {
    return undefined;
  }
  return { collectionId: state.activeCollection.id, operationId: state.selectedOperationId, environmentId, categories: state.designCategories };
}

/** A case the server will actually send: it needs no review, or the user marked it reviewed. */
const isReady = (c: { id: string; requiresReview: boolean }, reviewedCaseIds: readonly string[]): boolean => !c.requiresReview || reviewedCaseIds.includes(c.id);

/** The design result's cases, then the accepted AI proposals: everything the user can tick, review and run. */
export function selectableCases(state: StudioState): TestCase[] {
  return [...(state.design.kind === 'result' ? state.design.response.cases : []), ...state.ai.acceptedProposals];
}

/** Collection and environment the selected cases belong to: the design result's, else the active selection's. */
function runScope(state: StudioState): { collectionId: string; environmentId: string } | undefined {
  if (state.design.kind === 'result') return { collectionId: state.design.response.collectionId, environmentId: state.design.response.environmentId };
  const environmentId = state.draft?.environmentId ?? '';
  return state.activeCollection === undefined || environmentId === '' ? undefined : { collectionId: state.activeCollection.id, environmentId };
}

/** Undefined unless at least one selectable case is selected and the run limit holds. */
export function toRunRequest(state: StudioState): RunTestsRequest | undefined {
  const scope = runScope(state);
  const cases = selectableCases(state).filter((c) => state.selectedCaseIds.includes(c.id));
  if (scope === undefined || cases.length === 0 || state.selectedCaseIds.length + (state.includeIntentionalFailure ? 1 : 0) > MAX_CASES_PER_RUN) return undefined;
  return {
    ...scope,
    cases: cases.map((c) => ({ ...c, reviewed: state.reviewedCaseIds.includes(c.id) })),
    includeIntentionalFailure: state.includeIntentionalFailure,
  };
}

/** The run request, but only when at least one selected case is ready: an export of nothing but skipped cases is not offered. */
export function toExportRequest(state: StudioState): ExportPlaywrightRequest | undefined {
  const request = toRunRequest(state);
  if (request === undefined || !request.cases.some((c) => isReady(c, state.reviewedCaseIds))) return undefined;
  return request;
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

export function selectedOperation(state: StudioState): ApiOperation | undefined {
  return state.activeCollection?.operations.find((o) => o.id === state.selectedOperationId);
}

/** Selection, review and demo flag belong to one design result and go with it. */
const noExport = (): Pick<StudioState, 'exportState' | 'exportToken'> => ({ exportState: { kind: 'idle' }, exportToken: 0 });
const noCaseSelection = (state: StudioState): Pick<StudioState, 'selectedCaseIds' | 'reviewedCaseIds' | 'includeIntentionalFailure' | 'exportState' | 'exportToken' | 'ai'> => ({
  selectedCaseIds: [],
  reviewedCaseIds: [],
  includeIntentionalFailure: false,
  ...noExport(),
  ai: { ...state.ai, acceptedProposals: [] },
});

/** A preview or assist belongs to the operation and environment it was requested for; the mode status does not. */
const noAiResults = (state: StudioState): Pick<StudioState, 'ai' | 'aiToken'> => ({
  ai: { status: state.ai.status, preview: { kind: 'idle' }, assist: { kind: 'idle' }, contextFrom: 'preview', acceptedProposals: [] },
  aiToken: 0,
});

function withoutSelection(state: StudioState): StudioState {
  const next = { ...state };
  delete next.selectedOperationId;
  delete next.draft;
  return next;
}

export function studioReducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case 'view-changed':
      return { ...state, ui: { ...state.ui, view: action.view } };
    case 'request-tab-changed':
      return { ...state, ui: { ...state.ui, requestTab: action.tab } };
    case 'response-tab-changed':
      return { ...state, ui: { ...state.ui, responseTab: action.tab } };
    case 'result-filter-changed':
      return { ...state, ui: { ...state.ui, resultFilter: action.filter } };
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
        ...noCaseSelection(state),
        ...noAiResults(state),
        executeToken: 0,
        design: { kind: 'idle' },
        designToken: 0,
        run: { kind: 'idle' },
        runToken: 0,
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
      return {
        ...withoutSelection(state),
        ...noCaseSelection(state),
        ...noAiResults(state),
        executeToken: 0,
        design: { kind: 'idle' },
        designToken: 0,
        run: { kind: 'idle' },
        runToken: 0,
        activeCollection: action.collection,
        execution: { kind: 'idle' },
        filter: '',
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
        design: { kind: 'idle' },
        designToken: 0,
        ...noCaseSelection(state),
        ...noAiResults(state),
      };
    }
    case 'draft-changed': {
      if (state.draft === undefined) return state;
      const next = { ...state, draft: { ...state.draft, ...action.patch } };
      // A design result names the environment it was generated for, and an in-flight one must not land after a switch.
      const environmentChanged = action.patch.environmentId !== undefined && action.patch.environmentId !== state.draft.environmentId;
      return environmentChanged ? { ...next, design: { kind: 'idle' }, designToken: 0, ...noCaseSelection(state), ...noAiResults(state) } : next;
    }
    case 'param-changed':
      return state.draft === undefined
        ? state
        : { ...state, draft: { ...state.draft, [action.location]: { ...state.draft[action.location], [action.name]: action.value } } };
    case 'filter-changed':
      return { ...state, filter: action.filter };
    case 'execute-started':
      return { ...state, ui: { ...state.ui, responseTab: 'pretty' }, executeToken: action.token, execution: { kind: 'loading' } };
    case 'execute-succeeded':
      return action.token !== state.executeToken ? state : { ...state, execution: { kind: 'result', result: action.result } };
    case 'execute-failed':
      return action.token !== state.executeToken ? state : { ...state, execution: { kind: 'error', error: action.error } };
    case 'design-category-toggled':
      return {
        ...state,
        design: { kind: 'idle' },
        designToken: 0,
        ...noCaseSelection(state),
        designCategories: ALL_TEST_CATEGORIES.filter((c) => (c === action.category ? !state.designCategories.includes(c) : state.designCategories.includes(c))),
      };
    case 'design-started':
      return { ...state, ...noExport(), designToken: action.token, design: { kind: 'loading' } };
    case 'design-succeeded':
      return action.token !== state.designToken ? state : { ...state, ...noCaseSelection(state), design: { kind: 'result', response: action.response } };
    case 'design-failed':
      return action.token !== state.designToken ? state : { ...state, design: { kind: 'error', error: action.error } };
    case 'case-toggled': {
      if (!selectableCases(state).some((c) => c.id === action.caseId)) return state;
      const selected = state.selectedCaseIds.includes(action.caseId);
      return { ...state, ...noExport(), selectedCaseIds: selected ? state.selectedCaseIds.filter((id) => id !== action.caseId) : [...state.selectedCaseIds, action.caseId] };
    }
    case 'case-reviewed': {
      const found = selectableCases(state).find((c) => c.id === action.caseId);
      if (found === undefined || !found.requiresReview || state.reviewedCaseIds.includes(action.caseId)) return state;
      return { ...state, ...noExport(), reviewedCaseIds: [...state.reviewedCaseIds, action.caseId] };
    }
    case 'intentional-failure-toggled':
      return { ...state, ...noExport(), includeIntentionalFailure: !state.includeIntentionalFailure };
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
    case 'ai-proposal-accepted': {
      const proposal = state.ai.assist.kind === 'result' ? state.ai.assist.result.proposedTests.find((p) => p.id === action.caseId) : undefined;
      if (proposal === undefined || state.ai.acceptedProposals.some((p) => p.id === proposal.id)) return state;
      return {
        ...state,
        ...noExport(),
        ai: { ...state.ai, acceptedProposals: [...state.ai.acceptedProposals, proposal] },
        selectedCaseIds: state.selectedCaseIds.includes(proposal.id) ? state.selectedCaseIds : [...state.selectedCaseIds, proposal.id],
      };
    }
  }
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

export function filterResults(results: readonly TestRunResult[], filter: ResultFilter): TestRunResult[] {
  return results.filter((r) => filter === 'all' || r.verdict === filter);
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

export function activeEnvironment(state: StudioState): EnvironmentSummary | undefined {
  return state.environments.find((e) => e.id === state.draft?.environmentId);
}
