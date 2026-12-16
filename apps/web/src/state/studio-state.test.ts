import type { ApiCollection, ApiOperation, EnvironmentSummary, TestRunResult } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { aiAssistResponse, aiMockStatus, aiPreview, caseListResponse, exportResponse, generateResponse, runDetail, storedCase } from '../components/fixtures.js';
import {
  activeEnvironment,
  workEnvironment,
  bodyJsonError,
  caseTitle,
  countExecuted,
  defaultRequestTab,
  filterResults,
  formatRatio,
  defaultEnvironmentId,
  draftFromOperation,
  groupOperations,
  initialStudioState,
  assertionSummary,
  missingRequired,
  requestSummary,
  studioReducer,
  toExecuteRequest,
  toStoredExportRequest,
  type ResultFilter,
  type StudioState,
  type StudioView,
  operationScopeIds,
  visibleOperations,
} from './studio-state.js';

const param = (name: string, location: 'path' | 'query' | 'header', over: Record<string, unknown> = {}) => ({
  name,
  in: location,
  required: false,
  deprecated: false,
  serialization: { style: 'form', explode: true, supported: true },
  ...over,
});
const op = (over: Partial<ApiOperation> & Pick<ApiOperation, 'id' | 'path'>): ApiOperation => ({
  method: 'GET',
  tags: [],
  deprecated: false,
  security: [],
  requiresAuth: false,
  securitySource: 'none',
  authOptional: false,
  parameters: [],
  responses: {},
  ...over,
});
const getStation = op({
  id: 'getStation',
  path: '/stations/{id}',
  tags: ['stations'],
  summary: 'Fetch one',
  parameters: [param('id', 'path', { required: true, example: 'st-1' }), param('page', 'query', { schema: { type: 'integer', default: 1 } }), param('q', 'query', { examples: { a: { value: 'zz' } } })],
});
const create = op({
  id: 'create',
  method: 'POST',
  path: '/things',
  requestSchema: { required: true, content: { 'application/json': { example: { a: 1 } } } },
});
const collection = (dataClass: 'live' | 'synthetic' | 'local-file' = 'synthetic'): ApiCollection => ({
  id: 'col_1',
  title: 'T',
  version: '1',
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass, importedAt: '2026-12-16T00:00:00.000Z' },
  declaredServers: [],
  tags: [],
  globalSecurity: [],
  securitySchemes: [],
  operations: [getStation, create, op({ id: 'health', path: '/health' })],
});
const env = (id: string, mode: 'live' | 'offline', status: 'enabled' | 'disabled' = 'enabled'): EnvironmentSummary => ({
  id,
  label: id,
  status,
  verification: mode === 'offline' ? 'synthetic-fallback' : 'verified',
  mode,
  allowedMethods: ['GET'],
});
const envs = [env('qacraft-charge', 'live', 'disabled'), env('charge-fallback', 'offline'), env('charge-demo', 'live')];

describe('draftFromOperation and request building', () => {
  it('prefills from example, examples, schema default, then empty', () => {
    const d = draftFromOperation(getStation, 'charge-fallback');
    expect(d.pathParams).toEqual({ id: 'st-1' });
    expect(d.queryParams).toEqual({ page: '1', q: 'zz' });
    expect(draftFromOperation(create, 'e').body).toBe(JSON.stringify({ a: 1 }, null, 2));
  });
  it('lists missing required parameters and the body', () => {
    const d = { ...draftFromOperation(getStation, 'e'), pathParams: { id: ' ' } };
    expect(missingRequired(getStation, d)).toEqual(['id']);
    expect(missingRequired(create, { ...draftFromOperation(create, 'e'), body: '' })).toEqual(['body']);
  });
  it('drops empty values when building the request', () => {
    const d = { ...draftFromOperation(getStation, 'e'), queryParams: { page: '', q: 'x' } };
    expect(toExecuteRequest(d, 'col_1', 'getStation')).toEqual({
      collectionId: 'col_1',
      operationId: 'getStation',
      environmentId: 'e',
      pathParams: { id: 'st-1' },
      queryParams: { q: 'x' },
      headers: {},
    });
  });
  it('parses the body and detects invalid JSON', () => {
    const d = { ...draftFromOperation(create, 'e'), credentialRef: 'ref1' };
    expect(toExecuteRequest(d, 'c', 'create')).toMatchObject({ body: { a: 1 }, credentialRef: 'ref1' });
    expect(bodyJsonError({ ...d, body: '{' })).toBe('Body is not valid JSON');
    expect(bodyJsonError(d)).toBeNull();
  });
});

describe('groupOperations', () => {
  it('groups by first tag with an untagged default group and filters case-insensitively', () => {
    expect(groupOperations(collection(), '').map((g) => g.tag)).toEqual(['stations', 'default']);
    expect(groupOperations(collection(), 'FETCH ONE')[0]?.operations.map((o) => o.id)).toEqual(['getStation']);
    expect(groupOperations(collection(), 'THINGS')[0]?.operations.map((o) => o.id)).toEqual(['create']);
    expect(groupOperations(collection(), 'zzz')).toEqual([]);
  });
});

describe('defaultEnvironmentId', () => {
  it('prefers the fallback for synthetic and local-file, and a live environment for live', () => {
    expect(defaultEnvironmentId(collection('synthetic'), envs)).toBe('charge-fallback');
    expect(defaultEnvironmentId(collection('local-file'), envs)).toBe('charge-fallback');
    expect(defaultEnvironmentId(collection('live'), envs)).toBe('charge-demo');
  });
  it('never offers a disabled environment', () => {
    expect(defaultEnvironmentId(collection('live'), [env('qacraft-charge', 'live', 'disabled')])).toBe('');
  });
});

describe('studioReducer', () => {
  const loaded = (): StudioState => studioReducer({ ...initialStudioState, environments: envs, loadToken: 1 }, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } });
  it('handles import transitions', () => {
    expect(studioReducer(initialStudioState, { type: 'import-started', token: 1 }).importStatus).toEqual({ kind: 'loading' });
    const ok = loaded();
    expect(ok.importStatus).toMatchObject({ kind: 'ok', title: 'T', operationCount: 3, dataClass: 'synthetic' });
    expect(ok.collections).toHaveLength(1);
    const failed = studioReducer(ok, { type: 'import-failed', token: 1, error: { code: 'SPEC_INVALID', message: 'm' } });
    expect(failed.importStatus).toMatchObject({ kind: 'error' });
    expect(failed.activeCollection).toBeDefined();
  });
  it('selecting an operation populates the draft with the default environment', () => {
    const s = studioReducer(loaded(), { type: 'operation-selected', operationId: 'getStation' });
    expect(s.draft).toMatchObject({ environmentId: 'charge-fallback', pathParams: { id: 'st-1' } });
    expect(studioReducer(s, { type: 'param-changed', location: 'pathParams', name: 'id', value: 'x' }).draft?.pathParams['id']).toBe('x');
  });
  it('selecting a new collection resets the selection', () => {
    const selected = studioReducer(loaded(), { type: 'operation-selected', operationId: 'getStation' });
    const next = studioReducer(studioReducer(selected, { type: 'collection-open-started', token: 2 }), { type: 'collection-opened', token: 2, collection: collection('live') });
    expect(next.selectedOperationId).toBeUndefined();
    expect(next.draft).toBeUndefined();
    expect(next.execution).toEqual({ kind: 'idle' });
  });
  it('clears a failed-import error once a collection opens', () => {
    const failed = studioReducer({ ...initialStudioState, loadToken: 1 }, { type: 'import-failed', token: 1, error: { code: 'X', message: 'm' } });
    const opening = studioReducer(failed, { type: 'collection-open-started', token: 2 });
    const opened = studioReducer(opening, { type: 'collection-opened', token: 2, collection: collection() });
    expect(opened.importStatus).toEqual({ kind: 'idle' });
  });
  it('handles execute transitions', () => {
    const s = studioReducer(initialStudioState, { type: 'execute-started', token: 1 });
    expect(s.execution).toEqual({ kind: 'loading' });
    expect(studioReducer(s, { type: 'execute-failed', token: 1, error: { code: 'X', message: 'm' } }).execution).toMatchObject({ kind: 'error' });
  });
  it('drops an execute result that arrives after the selection changed', () => {
    const selected = studioReducer(loaded(), { type: 'operation-selected', operationId: 'getStation' });
    const sending = studioReducer(selected, { type: 'execute-started', token: 5 });
    const moved = studioReducer(sending, { type: 'operation-selected', operationId: 'health' });
    const late = studioReducer(moved, { type: 'execute-failed', token: 5, error: { code: 'X', message: 'm' } });
    expect(late.execution).toEqual({ kind: 'idle' });
  });
  it('clears a loading import when a collection-open supersedes it', () => {
    const importing = studioReducer(initialStudioState, { type: 'import-started', token: 1 });
    const opening = studioReducer(importing, { type: 'collection-open-started', token: 2 });
    expect(opening.importStatus).toEqual({ kind: 'idle' });
    expect(studioReducer(opening, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } }).activeCollection).toBeUndefined();
  });
  it('keeps a locally imported collection when the initial list resolves later', () => {
    const s = studioReducer(loaded(), { type: 'collections-loaded', collections: [] });
    expect(s.collections).toHaveLength(1);
  });
  it('drops a collection-open that resolves after a newer import started', () => {
    const opening = studioReducer(initialStudioState, { type: 'collection-open-started', token: 1 });
    const importing = studioReducer(opening, { type: 'import-started', token: 2 });
    const late = studioReducer(importing, { type: 'collection-opened', token: 1, collection: collection('live') });
    expect(late.activeCollection).toBeUndefined();
    const done = studioReducer(importing, { type: 'import-succeeded', token: 2, response: { collection: collection(), warnings: [] } });
    expect(studioReducer(done, { type: 'collection-opened', token: 1, collection: collection('live') }).activeCollection?.provenance.dataClass).toBe('synthetic');
  });
});

describe('request summaries', () => {
  it('summarises requests and assertions', () => {
    const request = { operationId: 'o', environmentId: 'e', pathParams: { id: 'a b' }, queryParams: { page_size: '101', q: '' }, headers: {} };
    expect(requestSummary(getStation, request)).toBe('GET /stations/a b?page_size=101&q=');
    expect(requestSummary(getStation, { ...request, pathParams: { id: '' }, queryParams: {} })).toBe('GET /stations/{id}');
    expect(assertionSummary({ type: 'status', expected: 422 })).toBe('status 422');
    expect(assertionSummary({ type: 'schema', schema: {}, dialect: 'openapi-3.0' })).toBe('schema (openapi-3.0)');
    expect(assertionSummary({ type: 'schema', schema: {} })).toBe('schema (no dialect)');
    expect(assertionSummary({ type: 'json-exists', path: '/a' })).toBe('exists /a');
    expect(assertionSummary({ type: 'json-equals', path: '/a', expected: 1 })).toBe('/a = 1');
  });
});

const importedState = (): StudioState => {
  const imported = studioReducer({ ...initialStudioState, environments: envs, loadToken: 1 }, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } });
  return studioReducer(imported, { type: 'operation-selected', operationId: 'getStation' });
};

describe('run state', () => {
  it('toggles the intentional-failure demo', () => {
    const on = studioReducer(importedState(), { type: 'intentional-failure-toggled' });
    expect(on.legacyDemo.includeIntentionalFailure).toBe(true);
    expect(studioReducer(on, { type: 'intentional-failure-toggled' }).legacyDemo.includeIntentionalFailure).toBe(false);
  });
  it('the demo flag resets with the selection (operation-selected, collection-opened, env change)', () => {
    const dirty = studioReducer(importedState(), { type: 'intentional-failure-toggled' });
    const cleared = { legacyDemo: { includeIntentionalFailure: false } };
    expect(studioReducer(dirty, { type: 'operation-selected', operationId: 'getStation' })).toMatchObject(cleared);
    expect(studioReducer({ ...dirty, loadToken: 2 }, { type: 'collection-opened', token: 2, collection: dirty.activeCollection as ApiCollection })).toMatchObject(cleared);
    expect(studioReducer(dirty, { type: 'draft-changed', patch: { environmentId: 'charge-demo' } })).toMatchObject(cleared);
  });
  it('moves through loading, result and failure, and drops stale run results by token', () => {
    const started = studioReducer(importedState(), { type: 'run-started', token: 9 });
    expect(started.run).toEqual({ kind: 'loading' });
    expect(started.runToken).toBe(9);
    expect(studioReducer(started, { type: 'run-succeeded', token: 8, run: runDetail }).run).toEqual({ kind: 'loading' });
    expect(studioReducer(started, { type: 'run-succeeded', token: 9, run: runDetail }).run).toEqual({ kind: 'result', run: runDetail });
    expect(studioReducer(started, { type: 'run-failed', token: 8, error: { code: 'X', message: 'm' } }).run).toEqual({ kind: 'loading' });
    expect(studioReducer(started, { type: 'run-failed', token: 9, error: { code: 'RUN_IN_PROGRESS', message: 'm' } }).run).toMatchObject({ kind: 'error' });
  });
  it('keeps the last run while browsing operations, and clears it on import or open', () => {
    const done = studioReducer(studioReducer(importedState(), { type: 'run-started', token: 9 }), { type: 'run-succeeded', token: 9, run: runDetail });
    expect(studioReducer(done, { type: 'operation-selected', operationId: 'getStation' }).run).toEqual({ kind: 'result', run: runDetail });
    const opened = studioReducer({ ...done, loadToken: 2 }, { type: 'collection-opened', token: 2, collection: done.activeCollection as ApiCollection });
    expect(opened.run).toEqual({ kind: 'idle' });
    const inFlight = studioReducer({ ...importedState(), loadToken: 2 }, { type: 'run-started', token: 9 });
    const reopened = studioReducer(inFlight, { type: 'collection-opened', token: 2, collection: inFlight.activeCollection as ApiCollection });
    expect(studioReducer(reopened, { type: 'run-succeeded', token: 9, run: runDetail }).run).toEqual({ kind: 'idle' });
  });
  it('formatRatio shows n/a for a null value', () => {
    expect(formatRatio(2, 3, 2 / 3)).toBe('2/3 (66.7%)');
    expect(formatRatio(1, 1, 1)).toBe('1/1 (100.0%)');
    expect(formatRatio(0, 0, null)).toBe('n/a (0 executed verdicts)');
  });
});

describe('export state', () => {
  const exported = (s: StudioState): StudioState => studioReducer(studioReducer(s, { type: 'export-started', token: 4 }), { type: 'export-succeeded', token: 4, response: exportResponse });

  it('moves through loading, result and failure, and drops stale results by token', () => {
    const started = studioReducer(importedState(), { type: 'export-started', token: 4 });
    expect(started).toMatchObject({ exportState: { kind: 'loading' }, exportToken: 4 });
    expect(studioReducer(started, { type: 'export-succeeded', token: 3, response: exportResponse }).exportState).toEqual({ kind: 'loading' });
    expect(studioReducer(started, { type: 'export-succeeded', token: 4, response: exportResponse }).exportState).toEqual({ kind: 'result', response: exportResponse });
    expect(studioReducer(started, { type: 'export-failed', token: 3, error: { code: 'X', message: 'm' } }).exportState).toEqual({ kind: 'loading' });
    expect(studioReducer(started, { type: 'export-failed', token: 4, error: { code: 'X', message: 'm' } }).exportState).toMatchObject({ kind: 'error' });
  });
  it('a selection change makes the export stale and resets it, so a late result cannot land', () => {
    const done = exported(importedState());
    expect(done.exportState.kind).toBe('result');
    const idle = { exportState: { kind: 'idle' }, exportToken: 0 };
    expect(studioReducer(done, { type: 'intentional-failure-toggled' })).toMatchObject(idle);
    expect(studioReducer(done, { type: 'operation-selected', operationId: 'getStation' })).toMatchObject(idle);
    expect(studioReducer(done, { type: 'draft-changed', patch: { environmentId: 'charge-demo' } })).toMatchObject(idle);
    const inFlight = studioReducer(importedState(), { type: 'export-started', token: 4 });
    const changed = studioReducer(inFlight, { type: 'intentional-failure-toggled' });
    expect(studioReducer(changed, { type: 'export-succeeded', token: 4, response: exportResponse }).exportState).toEqual({ kind: 'idle' });
  });
});

describe('ui state (view and tabs)', () => {
  const views: StudioView[] = ['overview', 'collections', 'client', 'designer', 'runner', 'reports', 'export', 'ai', 'security'];
  const busy: StudioState = {
    ...initialStudioState,
    activeCollection: collection(),
    selectedOperationId: 'getStation',
    draft: draftFromOperation(getStation, 'e'),
    run: { kind: 'result', run: runDetail },
    exportState: { kind: 'result', response: exportResponse },
    suite: { ...initialStudioState.suite, selectedCaseIds: ['tcr_0123456789abcdef'] },
  };

  it('starts on the overview', () => {
    expect(initialStudioState.ui).toEqual({ view: 'overview', responseTab: 'pretty', resultFilter: 'all', reportGroupBy: 'none' });
  });
  it.each(views)('view-changed to %s changes only ui.view', (view) => {
    const next = studioReducer(busy, { type: 'view-changed', view });
    expect(next).toEqual({ ...busy, ui: { ...busy.ui, view } });
    for (const key of ['activeCollection', 'draft', 'run', 'exportState', 'suite'] as const) expect(next[key]).toBe(busy[key]);
  });
  it('tab and filter actions change only ui; selection, send and run reset their own tab', () => {
    let state = studioReducer(busy, { type: 'view-changed', view: 'client' });
    state = studioReducer(state, { type: 'request-tab-changed', tab: 'auth' });
    state = studioReducer(state, { type: 'response-tab-changed', tab: 'raw' });
    state = studioReducer(state, { type: 'result-filter-changed', filter: 'failed' });
    expect(state.ui).toEqual({ view: 'client', requestTab: 'auth', responseTab: 'raw', resultFilter: 'failed', reportGroupBy: 'none' });
    expect(state.run).toBe(busy.run);
    expect(studioReducer(state, { type: 'execute-started', token: 1 }).ui).toEqual({ ...state.ui, responseTab: 'pretty' });
    expect(studioReducer(state, { type: 'run-started', token: 1 }).ui).toEqual({ ...state.ui, resultFilter: 'all' });
    const selected = studioReducer(state, { type: 'operation-selected', operationId: 'getStation' });
    expect(selected.ui.requestTab).toBeUndefined();
    expect(selected.ui.view).toBe('client');
    expect(studioReducer(state, { type: 'collection-opened', token: 0, collection: collection() }).ui.view).toBe('client');
  });
  it('keeps a negative parameter value verbatim', () => {
    const state = studioReducer(busy, { type: 'param-changed', location: 'queryParams', name: 'page', value: '-1' });
    expect(state.draft?.queryParams['page']).toBe('-1');
  });
  it('defaultRequestTab picks the first non-empty section', () => {
    expect(defaultRequestTab(getStation)).toBe('path');
    expect(defaultRequestTab(op({ id: 'a', path: '/a', parameters: [param('q', 'query')] }))).toBe('query');
    expect(defaultRequestTab(op({ id: 'b', path: '/b', parameters: [param('h', 'header')] }))).toBe('headers');
    expect(defaultRequestTab(create)).toBe('body');
    expect(defaultRequestTab(op({ id: 'c', path: '/c', requiresAuth: true }))).toBe('auth');
    expect(defaultRequestTab(op({ id: 'd', path: '/d' }))).toBe('path');
  });
  it('filterResults and countExecuted', () => {
    const ids = (f: ResultFilter) => filterResults(runDetail.results, f).map((r) => r.testCaseId);
    expect(ids('all')).toHaveLength(5);
    expect(ids('passed')).toEqual(['tc_pass']);
    expect(ids('failed')).toEqual(['tc_fail', 'tc_demo']);
    expect(ids('error')).toEqual(['tc_error']);
    expect(ids('skipped')).toEqual(['tc_skip']);
    const run = { kind: 'result', run: runDetail } as const;
    expect(countExecuted(run, 'positive')).toBe(4);
    expect(countExecuted(run, 'pairwise')).toBe(0);
    expect(countExecuted(run, 'positive', 'getStation')).toBe(4);
    expect(countExecuted(run, 'positive', 'otherOperation')).toBeUndefined();
    expect(countExecuted({ kind: 'idle' }, 'positive')).toBeUndefined();
  });
  it('caseTitle takes the first sentence, truncates and falls back', () => {
    const [tc] = generateResponse.cases;
    if (tc === undefined) throw new Error('fixture has no case');
    expect(caseTitle(tc)).toBe('positive baseline');
    expect(caseTitle({ ...tc, rationale: 'Value path.id is short. More text.' })).toBe('Value path.id is short');
    const long = caseTitle({ ...tc, rationale: 'x'.repeat(200) });
    expect(long).toHaveLength(80);
    expect(long.endsWith('…')).toBe(true);
    expect(caseTitle({ ...tc, category: 'boundary', rationale: ' ' })).toBe('Boundary case');
  });
  it('workEnvironment follows workEnvironmentId, not the draft', () => {
    const environments = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] as unknown as StudioState['environments'];
    expect(workEnvironment({ ...initialStudioState, environments, workEnvironmentId: 'b' })?.label).toBe('B');
    expect(workEnvironment({ ...initialStudioState, environments, workEnvironmentId: '' })).toBeUndefined();
  });
  it('activeEnvironment is the draft environment', () => {
    const environments: EnvironmentSummary[] = [{ id: 'e', label: 'E', status: 'enabled', verification: 'synthetic-fallback', mode: 'offline', allowedMethods: ['GET'] }];
    expect(activeEnvironment({ ...busy, environments })?.label).toBe('E');
    expect(activeEnvironment({ ...initialStudioState, environments })).toBeUndefined();
  });
});

describe('ai state', () => {
  const proposal = aiAssistResponse.proposedTests[0] as (typeof aiAssistResponse.proposedTests)[number];
  const selected = importedState;
  const assisted = (s: StudioState = selected()): StudioState => studioReducer(studioReducer(s, { type: 'ai-assist-started', token: 7 }), { type: 'ai-assist-succeeded', token: 7, response: aiAssistResponse });
  const accepted = (s: StudioState = assisted()): StudioState => studioReducer(s, { type: 'ai-proposal-adopted', proposalId: proposal.id });

  it('loads the status or its failure', () => {
    expect(initialStudioState.ai.status).toEqual({ kind: 'loading' });
    expect(studioReducer(initialStudioState, { type: 'ai-status-loaded', status: aiMockStatus }).ai.status).toEqual({ kind: 'ok', status: aiMockStatus });
    expect(studioReducer(initialStudioState, { type: 'ai-status-failed', error: { code: 'NETWORK', message: 'm' } }).ai.status).toMatchObject({ kind: 'error' });
  });
  it('moves preview and assist through loading, result and failure, dropping stale tokens', () => {
    const previewing = studioReducer(selected(), { type: 'ai-preview-started', token: 3 });
    expect(previewing.ai.preview).toEqual({ kind: 'loading' });
    expect(studioReducer(previewing, { type: 'ai-preview-succeeded', token: 2, response: aiPreview }).ai.preview).toEqual({ kind: 'loading' });
    expect(studioReducer(previewing, { type: 'ai-preview-succeeded', token: 3, response: aiPreview }).ai.preview).toEqual({ kind: 'result', result: aiPreview });
    expect(studioReducer(previewing, { type: 'ai-preview-failed', token: 3, error: { code: 'X', message: 'm' } }).ai.preview).toMatchObject({ kind: 'error' });
    const assisting = studioReducer(selected(), { type: 'ai-assist-started', token: 4 });
    expect(studioReducer(assisting, { type: 'ai-assist-succeeded', token: 3, response: aiAssistResponse }).ai.assist).toEqual({ kind: 'loading' });
    expect(studioReducer(assisting, { type: 'ai-assist-failed', token: 3, error: { code: 'AI_DISABLED', message: 'm' } }).ai.assist).toEqual({ kind: 'loading' });
    expect(studioReducer(assisting, { type: 'ai-assist-failed', token: 4, error: { code: 'AI_DISABLED', message: 'm' } }).ai.assist).toMatchObject({ kind: 'error', error: { code: 'AI_DISABLED' } });
  });
  it('starting one request cannot strand the other in a spinner', () => {
    const both = studioReducer(studioReducer(selected(), { type: 'ai-assist-started', token: 4 }), { type: 'ai-preview-started', token: 5 });
    expect(both.ai.assist).toEqual({ kind: 'idle' });
    expect(both.ai.preview).toEqual({ kind: 'loading' });
  });
  it('"What is sent" follows whichever result finished last', () => {
    const previewed = studioReducer(studioReducer(assisted(), { type: 'ai-preview-started', token: 8 }), { type: 'ai-preview-succeeded', token: 8, response: aiPreview });
    expect(previewed.ai.contextFrom).toBe('preview');
    expect(previewed.ai.assist).toEqual({ kind: 'result', result: aiAssistResponse });
    expect(assisted(previewed).ai.contextFrom).toBe('assist');
  });
  it('an assist result changes neither the stored-case selection nor the adopted proposals', () => {
    const before = selected();
    const after = assisted(before);
    expect([after.suite, after.ai.adoptedProposalIds]).toEqual([before.suite, []]);
    expect(after.ai.assist).toEqual({ kind: 'result', result: aiAssistResponse });
  });
  it('accepting records the proposal once and touches no stored selection', () => {
    const next = accepted();
    expect(next.ai.adoptedProposalIds).toEqual([proposal.id]);
    expect(next.suite.selectedCaseIds).toEqual([]);
    expect(accepted(next)).toEqual(next);
  });
  it('accepting an id that is not in the current assist result is a no-op', () => {
    expect(studioReducer(assisted(), { type: 'ai-proposal-adopted', proposalId: 'ai_ffffffffffffffff' })).toEqual(assisted());
    expect(studioReducer(selected(), { type: 'ai-proposal-adopted', proposalId: proposal.id })).toEqual(selected());
  });
  it('operation-selected, an environment change and a new import clear adopted proposal ids and AI results', () => {
    const dirty = accepted();
    const cleared = { ai: { preview: { kind: 'idle' }, assist: { kind: 'idle' }, adoptedProposalIds: [] } };
    expect(studioReducer(dirty, { type: 'operation-selected', operationId: 'getStation' })).toMatchObject(cleared);
    expect(studioReducer(dirty, { type: 'draft-changed', patch: { environmentId: 'charge-demo' } })).toMatchObject(cleared);
    expect(studioReducer({ ...dirty, loadToken: 2 }, { type: 'collection-opened', token: 2, collection: dirty.activeCollection as ApiCollection })).toMatchObject(cleared);
    expect(studioReducer(dirty, { type: 'operation-selected', operationId: 'getStation' }).ai.status).toEqual(dirty.ai.status);
  });
  it('a stale assist result is dropped after the selection changed', () => {
    const inFlight = studioReducer(selected(), { type: 'ai-assist-started', token: 7 });
    const moved = studioReducer(inFlight, { type: 'operation-selected', operationId: 'getStation' });
    expect(studioReducer(moved, { type: 'ai-assist-succeeded', token: 7, response: aiAssistResponse }).ai.assist).toEqual({ kind: 'idle' });
  });
});

describe('auth and work environment state', () => {
  it('environments-loaded sets the work environment through the default', () => {
    expect(initialStudioState.workEnvironmentId).toBe('');
    expect(studioReducer(initialStudioState, { type: 'environments-loaded', environments: envs }).workEnvironmentId).toBe('charge-fallback');
    const opened = studioReducer({ ...initialStudioState, loadToken: 1 }, { type: 'collection-opened', token: 1, collection: collection('live') });
    expect(studioReducer(opened, { type: 'environments-loaded', environments: envs }).workEnvironmentId).toBe('charge-demo');
  });
  it('work-environment-changed keeps the operation selection but drops the export and the suite selection', () => {
    const base = studioReducer(initialStudioState, { type: 'environments-loaded', environments: envs });
    const selected: StudioState = { ...base, suite: { ...base.suite, selectedCaseIds: ['a'] }, selectedOperationId: 'x', exportState: { kind: 'loading' }, exportToken: 3 };
    const next = studioReducer(selected, { type: 'work-environment-changed', environmentId: 'charge-demo' });
    expect(next.workEnvironmentId).toBe('charge-demo');
    expect(next.suite.selectedCaseIds).toEqual([]);
    expect(next.selectedOperationId).toBe('x');
    expect(next.exportState).toEqual({ kind: 'idle' });
  });
  it('forwards auth actions to the auth slice', () => {
    const next = studioReducer(initialStudioState, { type: 'auth-profile-selected', profileId: 'p' });
    expect(next.auth.selectedProfileId).toBe('p');
  });
  it('toExecuteRequest adds confirmStateChange only when asked', () => {
    const d = draftFromOperation(create, 'charge-fallback');
    expect(toExecuteRequest(d, 'c', 'create')).not.toHaveProperty('confirmStateChange');
    expect(toExecuteRequest(d, 'c', 'create', { confirmStateChange: true })).toMatchObject({ confirmStateChange: true });
    expect(toExecuteRequest(d, 'c', 'create', {})).not.toHaveProperty('confirmStateChange');
  });
});

describe('operation selection', () => {
  const base = (): StudioState => studioReducer({ ...initialStudioState, loadToken: 1 }, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } });
  const reopen = (state: StudioState, col: ApiCollection): StudioState =>
    studioReducer(studioReducer(state, { type: 'collection-open-started', token: 5 }), { type: 'collection-opened', token: 5, collection: col });

  it('operation selection survives view-changed and filter-changed', () => {
    const picked = studioReducer(base(), { type: 'operations-toggled', ids: ['getStation', 'create'], selected: true });
    expect(picked.operationSelection).toEqual({ collectionId: 'col_1', ids: ['getStation', 'create'], pruned: 0 });
    const moved = studioReducer(studioReducer(picked, { type: 'view-changed', view: 'client' }), { type: 'filter-changed', filter: 'x' });
    expect(moved.operationSelection).toEqual(picked.operationSelection);
    expect(studioReducer(picked, { type: 'operations-toggled', ids: ['create'], selected: false }).operationSelection.ids).toEqual(['getStation']);
    expect(studioReducer(picked, { type: 'operation-selection-cleared' }).operationSelection.ids).toEqual([]);
  });
  it('re-opening the same collection prunes stale ids', () => {
    const picked = studioReducer(base(), { type: 'operations-toggled', ids: ['getStation', 'create'], selected: true });
    const smaller = { ...collection(), operations: [getStation] };
    expect(reopen(picked, smaller).operationSelection).toEqual({ collectionId: 'col_1', ids: ['getStation'], pruned: 1 });
  });
  it('opening another collection clears operation selection', () => {
    const picked = studioReducer(base(), { type: 'operations-toggled', ids: ['getStation'], selected: true });
    expect(reopen(picked, { ...collection(), id: 'col_2' }).operationSelection).toEqual({ collectionId: 'col_2', ids: [], pruned: 0 });
  });
  it('operation-selected does not change bulk selection', () => {
    const picked = studioReducer(base(), { type: 'operations-toggled', ids: ['create'], selected: true });
    const active = studioReducer(picked, { type: 'operation-selected', operationId: 'getStation' });
    expect(active.operationSelection).toEqual(picked.operationSelection);
    expect(studioReducer(active, { type: 'operations-toggled', ids: ['health'], selected: true }).selectedOperationId).toBe('getStation');
  });
  it('method filter narrows visibleOperations; methods on the same path stay distinct ids', () => {
    const twin = op({ id: 'postThings', method: 'POST', path: '/things' });
    const col = { ...collection(), operations: [...collection().operations, twin, op({ id: 'getThings', path: '/things' })] };
    const s = studioReducer(studioReducer({ ...initialStudioState, loadToken: 1 }, { type: 'import-succeeded', token: 1, response: { collection: col, warnings: [] } }), { type: 'method-filter-toggled', method: 'POST' });
    expect(s.methodFilter).toEqual(['POST']);
    expect(visibleOperations(s).map((o) => o.id)).toEqual(['create', 'postThings']);
    expect(operationScopeIds(s)).toEqual(['getStation', 'create', 'health', 'postThings', 'getThings']);
    expect(studioReducer(s, { type: 'method-filter-toggled', method: 'POST' }).methodFilter).toEqual([]);
  });
});

describe('report and history state', () => {
  const summary = { runs: [], storage: 'in-memory' as const };
  it('history-run-opened sets run and resets the filter', () => {
    const filtered = studioReducer(initialStudioState, { type: 'result-filter-changed', filter: 'blocked' });
    const next = studioReducer(filtered, { type: 'history-run-opened', run: runDetail });
    expect(next.run).toEqual({ kind: 'result', run: runDetail });
    expect(next.ui.resultFilter).toBe('all');
  });
  it('stores the run list, its failure and the group-by choice', () => {
    expect(initialStudioState.runs).toEqual({ kind: 'idle' });
    expect(initialStudioState.ui.reportGroupBy).toBe('none');
    expect(studioReducer(initialStudioState, { type: 'runs-loaded', response: summary }).runs).toEqual({ kind: 'ok', response: summary });
    expect(studioReducer(initialStudioState, { type: 'runs-failed', error: { code: 'NETWORK', message: 'm' } }).runs.kind).toBe('error');
    expect(studioReducer(initialStudioState, { type: 'report-group-changed', groupBy: 'origin' }).ui.reportGroupBy).toBe('origin');
  });
  it('blocked filter selects blocked skips; skipped still includes them', () => {
    const blocked = { ...runDetail.results[3], testCaseId: 'tc_blocked', skipReason: 'blocked' as const } as TestRunResult;
    const results = [...runDetail.results, blocked];
    expect(filterResults(results, 'blocked').map((r) => r.testCaseId)).toEqual(['tc_blocked']);
    expect(filterResults(results, 'skipped').map((r) => r.testCaseId)).toEqual(['tc_skip', 'tc_blocked']);
  });
  it('toStoredExportRequest builds refs from the selected stored cases, and a new selection drops a stale export', () => {
    expect(toStoredExportRequest(initialStudioState)).toBeUndefined();
    const base = importedState();
    const a = storedCase({ id: 'tcr_aaaaaaaaaaaaaaaa', revision: 3 });
    const withList: StudioState = { ...base, workEnvironmentId: 'charge-fallback', suite: { ...base.suite, list: { kind: 'ok', response: caseListResponse([a]) } } };
    const picked = studioReducer(withList, { type: 'cases-toggled', ids: [a.id], selected: true });
    expect(toStoredExportRequest(picked)).toEqual({ collectionId: picked.activeCollection?.id, environmentId: picked.workEnvironmentId, refs: [{ id: a.id, revision: 3 }] });
    const exported = { ...picked, exportState: { kind: 'loading' } } as StudioState;
    expect(studioReducer(exported, { type: 'case-selection-cleared' }).exportState).toEqual({ kind: 'idle' });
  });
});
