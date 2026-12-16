import { MAX_CASES_PER_RUN, type ApiCollection, type ApiOperation, type EnvironmentSummary, type GenerateTestsResponse } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { aiAssistResponse, aiMockStatus, aiPreview, exportResponse, generateResponse, runDetail } from '../components/fixtures.js';
import {
  activeEnvironment,
  bodyJsonError,
  caseTitle,
  countExecuted,
  defaultRequestTab,
  filterResults,
  formatRatio,
  toRunRequest,
  defaultEnvironmentId,
  draftFromOperation,
  groupOperations,
  initialStudioState,
  assertionSummary,
  missingRequired,
  requestSummary,
  toGenerateRequest,
  studioReducer,
  toExecuteRequest,
  toExportRequest,
  type ResultFilter,
  selectableCases,
  type StudioState,
  type StudioView,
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

describe('test design state', () => {
  const response: GenerateTestsResponse = {
    collectionId: 'col_1',
    operationId: 'getStation',
    environmentId: 'charge-fallback',
    dataClass: 'synthetic',
    cases: [],
    warnings: [],
    truncated: false,
  };
  const withOperation = (): StudioState => {
    const imported = studioReducer({ ...initialStudioState, environments: envs, loadToken: 1 }, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } });
    return studioReducer(imported, { type: 'operation-selected', operationId: 'getStation' });
  };

  const withoutDraft = (s: StudioState): StudioState => Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'draft')) as unknown as StudioState;

  it('starts with every category selected and toggles one', () => {
    expect(initialStudioState.designCategories).toEqual(['positive', 'negative', 'boundary', 'pairwise']);
    const s = studioReducer(initialStudioState, { type: 'design-category-toggled', category: 'negative' });
    expect(s.designCategories).toEqual(['positive', 'boundary', 'pairwise']);
    expect(studioReducer(s, { type: 'design-category-toggled', category: 'negative' }).designCategories).toEqual(['positive', 'negative', 'boundary', 'pairwise']);
  });
  it('moves through loading, result and failure', () => {
    const s = studioReducer(initialStudioState, { type: 'design-started', token: 1 });
    expect(s.design).toEqual({ kind: 'loading' });
    expect(studioReducer(s, { type: 'design-succeeded', token: 1, response }).design).toEqual({ kind: 'result', response });
    expect(studioReducer(s, { type: 'design-failed', token: 1, error: { code: 'X', message: 'm' } }).design).toMatchObject({ kind: 'error' });
  });
  it('drops a stale result after the operation changes or the token differs', () => {
    const sending = studioReducer(withOperation(), { type: 'design-started', token: 7 });
    expect(studioReducer(sending, { type: 'design-succeeded', token: 6, response }).design).toEqual({ kind: 'loading' });
    const moved = studioReducer(sending, { type: 'operation-selected', operationId: 'getStation' });
    expect(moved.design).toEqual({ kind: 'idle' });
    expect(moved.designToken).toBe(0);
    expect(studioReducer(moved, { type: 'design-succeeded', token: 7, response }).design).toEqual({ kind: 'idle' });
  });
  it('resets the design when a collection is imported or opened', () => {
    const done = studioReducer(withOperation(), { type: 'design-started', token: 1 });
    const opened = studioReducer({ ...done, loadToken: 2 }, { type: 'collection-opened', token: 2, collection: done.activeCollection as ApiCollection });
    expect(opened.design).toEqual({ kind: 'idle' });
    expect(opened.designToken).toBe(0);
    const imported = studioReducer({ ...done, loadToken: 3 }, { type: 'import-succeeded', token: 3, response: { collection: done.activeCollection as ApiCollection, warnings: [] } });
    expect(imported.design).toEqual({ kind: 'idle' });
    expect(imported.designToken).toBe(0);
  });
  it('drops a stale failure by token', () => {
    const sending = studioReducer(withOperation(), { type: 'design-started', token: 7 });
    expect(studioReducer(sending, { type: 'design-failed', token: 6, error: { code: 'X', message: 'm' } }).design).toEqual({ kind: 'loading' });
    expect(studioReducer(sending, { type: 'design-failed', token: 7, error: { code: 'X', message: 'm' } }).design).toMatchObject({ kind: 'error' });
  });
  it('resets the design, and invalidates the in-flight token, when the environment or categories change', () => {
    const sending = studioReducer(withOperation(), { type: 'design-started', token: 7 });
    const switched = studioReducer(sending, { type: 'draft-changed', patch: { environmentId: 'charge-demo' } });
    expect(switched.design).toEqual({ kind: 'idle' });
    expect(studioReducer(switched, { type: 'design-succeeded', token: 7, response }).design).toEqual({ kind: 'idle' });
    const same = studioReducer(sending, { type: 'draft-changed', patch: { environmentId: 'charge-fallback' } });
    expect(same.design).toEqual({ kind: 'loading' });
    const toggled = studioReducer(sending, { type: 'design-category-toggled', category: 'negative' });
    expect(toggled.design).toEqual({ kind: 'idle' });
    expect(studioReducer(toggled, { type: 'design-succeeded', token: 7, response }).design).toEqual({ kind: 'idle' });
  });
  it('builds a request only when everything needed is selected', () => {
    const ready = withOperation();
    expect(toGenerateRequest(ready)).toEqual({ collectionId: ready.activeCollection?.id, operationId: 'getStation', environmentId: 'charge-fallback', categories: ['positive', 'negative', 'boundary', 'pairwise'] });
    expect(toGenerateRequest(initialStudioState)).toBeUndefined();
    expect(toGenerateRequest({ ...ready, designCategories: [] })).toBeUndefined();
    expect(toGenerateRequest(withoutDraft(ready))).toBeUndefined();
    expect(toGenerateRequest({ ...ready, draft: { ...(ready.draft as NonNullable<StudioState['draft']>), environmentId: '' } })).toBeUndefined();
  });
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

describe('run state', () => {
  const [needsReview, plain] = generateResponse.cases as [(typeof generateResponse.cases)[number], (typeof generateResponse.cases)[number]];
  const designed = (): StudioState => {
    const base: StudioState = { ...initialStudioState, environments: envs, loadToken: 1 };
    const imported = studioReducer(base, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } });
    const selected = studioReducer(imported, { type: 'operation-selected', operationId: 'getStation' });
    const started = studioReducer(selected, { type: 'design-started', token: 5 });
    return studioReducer(started, { type: 'design-succeeded', token: 5, response: generateResponse });
  };
  const toggled = (s: StudioState, ...ids: string[]): StudioState => ids.reduce((acc, caseId) => studioReducer(acc, { type: 'case-toggled', caseId }), s);

  it('selection is empty after design-succeeded (also for a live environment)', () => {
    const regenerated = studioReducer(studioReducer(toggled(designed(), plain.id), { type: 'design-started', token: 6 }), { type: 'design-succeeded', token: 6, response: { ...generateResponse, environmentId: 'charge-demo' } });
    expect(regenerated.selectedCaseIds).toEqual([]);
    expect(regenerated.reviewedCaseIds).toEqual([]);
    expect(designed().selectedCaseIds).toEqual([]);
  });
  it('a regeneration clears the export for cases that are no longer shown, even when it fails', () => {
    const exported: StudioState = { ...toggled(designed(), plain.id), exportToken: 3, exportState: { kind: 'loading' } };
    const started = studioReducer(exported, { type: 'design-started', token: 6 });
    expect(started.exportState).toEqual({ kind: 'idle' });
    expect(started.exportToken).toBe(0);
    expect(studioReducer(started, { type: 'design-failed', token: 6, error: { code: 'X', message: 'm' } }).exportState).toEqual({ kind: 'idle' });
  });
  it('case-toggled adds/removes only ids of the current design', () => {
    const one = toggled(designed(), plain.id);
    expect(one.selectedCaseIds).toEqual([plain.id]);
    expect(toggled(one, plain.id).selectedCaseIds).toEqual([]);
    expect(toggled(designed(), 'tc_unknown').selectedCaseIds).toEqual([]);
    expect(studioReducer(initialStudioState, { type: 'case-toggled', caseId: plain.id }).selectedCaseIds).toEqual([]);
  });
  it('case-reviewed only affects requiresReview cases', () => {
    const reviewed = studioReducer(designed(), { type: 'case-reviewed', caseId: needsReview.id });
    expect(reviewed.reviewedCaseIds).toEqual([needsReview.id]);
    expect(studioReducer(reviewed, { type: 'case-reviewed', caseId: needsReview.id }).reviewedCaseIds).toEqual([needsReview.id]);
    expect(studioReducer(designed(), { type: 'case-reviewed', caseId: plain.id }).reviewedCaseIds).toEqual([]);
    expect(studioReducer(designed(), { type: 'case-reviewed', caseId: 'tc_unknown' }).reviewedCaseIds).toEqual([]);
  });
  it('toggles the intentional-failure demo', () => {
    const on = studioReducer(designed(), { type: 'intentional-failure-toggled' });
    expect(on.includeIntentionalFailure).toBe(true);
    expect(studioReducer(on, { type: 'intentional-failure-toggled' }).includeIntentionalFailure).toBe(false);
  });
  it('selection, review and demo reset with design (operation-selected, collection-opened, env change, category toggle)', () => {
    const dirty = studioReducer(studioReducer(toggled(designed(), plain.id, needsReview.id), { type: 'case-reviewed', caseId: needsReview.id }), { type: 'intentional-failure-toggled' });
    expect(dirty).toMatchObject({ selectedCaseIds: [plain.id, needsReview.id], reviewedCaseIds: [needsReview.id], includeIntentionalFailure: true });
    const cleared = { selectedCaseIds: [], reviewedCaseIds: [], includeIntentionalFailure: false };
    expect(studioReducer(dirty, { type: 'operation-selected', operationId: 'getStation' })).toMatchObject(cleared);
    expect(studioReducer({ ...dirty, loadToken: 2 }, { type: 'collection-opened', token: 2, collection: dirty.activeCollection as ApiCollection })).toMatchObject(cleared);
    expect(studioReducer({ ...dirty, loadToken: 2 }, { type: 'import-succeeded', token: 2, response: { collection: dirty.activeCollection as ApiCollection, warnings: [] } })).toMatchObject(cleared);
    expect(studioReducer(dirty, { type: 'draft-changed', patch: { environmentId: 'charge-demo' } })).toMatchObject(cleared);
    expect(studioReducer(dirty, { type: 'design-category-toggled', category: 'negative' })).toMatchObject(cleared);
    expect(studioReducer(dirty, { type: 'draft-changed', patch: { environmentId: 'charge-fallback' } })).toMatchObject({ selectedCaseIds: [plain.id, needsReview.id] });
  });
  it('toRunRequest is undefined with no selection and over the limit; otherwise includes reviewed flags in response order', () => {
    expect(toRunRequest(designed())).toBeUndefined();
    expect(toRunRequest(initialStudioState)).toBeUndefined();
    const ready = studioReducer(toggled(designed(), plain.id, needsReview.id), { type: 'case-reviewed', caseId: needsReview.id });
    expect(toRunRequest(ready)).toEqual({
      collectionId: generateResponse.collectionId,
      environmentId: generateResponse.environmentId,
      cases: [
        { ...needsReview, reviewed: true },
        { ...plain, reviewed: false },
      ],
      includeIntentionalFailure: false,
    });
    const over = { ...ready, selectedCaseIds: Array.from({ length: MAX_CASES_PER_RUN }, (_v, i) => `x${i}`), includeIntentionalFailure: true };
    expect(toRunRequest(over)).toBeUndefined();
    expect(toRunRequest({ ...ready, includeIntentionalFailure: true })?.includeIntentionalFailure).toBe(true);
  });
  it('moves through loading, result and failure, and drops stale run results by token', () => {
    const started = studioReducer(designed(), { type: 'run-started', token: 9 });
    expect(started.run).toEqual({ kind: 'loading' });
    expect(started.runToken).toBe(9);
    expect(studioReducer(started, { type: 'run-succeeded', token: 8, run: runDetail }).run).toEqual({ kind: 'loading' });
    expect(studioReducer(started, { type: 'run-succeeded', token: 9, run: runDetail }).run).toEqual({ kind: 'result', run: runDetail });
    expect(studioReducer(started, { type: 'run-failed', token: 8, error: { code: 'X', message: 'm' } }).run).toEqual({ kind: 'loading' });
    expect(studioReducer(started, { type: 'run-failed', token: 9, error: { code: 'RUN_IN_PROGRESS', message: 'm' } }).run).toMatchObject({ kind: 'error' });
  });
  it('keeps the last run while browsing operations, and clears it on import or open', () => {
    const done = studioReducer(studioReducer(designed(), { type: 'run-started', token: 9 }), { type: 'run-succeeded', token: 9, run: runDetail });
    expect(studioReducer(done, { type: 'operation-selected', operationId: 'getStation' }).run).toEqual({ kind: 'result', run: runDetail });
    const opened = studioReducer({ ...done, loadToken: 2 }, { type: 'collection-opened', token: 2, collection: done.activeCollection as ApiCollection });
    expect(opened.run).toEqual({ kind: 'idle' });
    const inFlight = studioReducer({ ...designed(), loadToken: 2 }, { type: 'run-started', token: 9 });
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
  const [needsReview, plain] = generateResponse.cases as [(typeof generateResponse.cases)[number], (typeof generateResponse.cases)[number]];
  const designed = (): StudioState => {
    const base: StudioState = { ...initialStudioState, environments: envs, loadToken: 1 };
    const imported = studioReducer(base, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } });
    const selected = studioReducer(imported, { type: 'operation-selected', operationId: 'getStation' });
    return studioReducer(studioReducer(selected, { type: 'design-started', token: 5 }), { type: 'design-succeeded', token: 5, response: generateResponse });
  };
  const toggled = (s: StudioState, ...ids: string[]): StudioState => ids.reduce((acc, caseId) => studioReducer(acc, { type: 'case-toggled', caseId }), s);
  const exported = (s: StudioState): StudioState => studioReducer(studioReducer(s, { type: 'export-started', token: 4 }), { type: 'export-succeeded', token: 4, response: exportResponse });

  it('toExportRequest needs at least one ready selected case', () => {
    expect(toExportRequest(designed())).toBeUndefined();
    const onlyUnreviewed = toggled(designed(), needsReview.id);
    expect(toRunRequest(onlyUnreviewed)).toBeDefined();
    expect(toExportRequest(onlyUnreviewed)).toBeUndefined();
    expect(toExportRequest(studioReducer(onlyUnreviewed, { type: 'case-reviewed', caseId: needsReview.id }))).toBeDefined();
    expect(toExportRequest(toggled(designed(), plain.id))).toEqual(toRunRequest(toggled(designed(), plain.id)));
  });
  it('moves through loading, result and failure, and drops stale results by token', () => {
    const started = studioReducer(designed(), { type: 'export-started', token: 4 });
    expect(started).toMatchObject({ exportState: { kind: 'loading' }, exportToken: 4 });
    expect(studioReducer(started, { type: 'export-succeeded', token: 3, response: exportResponse }).exportState).toEqual({ kind: 'loading' });
    expect(studioReducer(started, { type: 'export-succeeded', token: 4, response: exportResponse }).exportState).toEqual({ kind: 'result', response: exportResponse });
    expect(studioReducer(started, { type: 'export-failed', token: 3, error: { code: 'X', message: 'm' } }).exportState).toEqual({ kind: 'loading' });
    expect(studioReducer(started, { type: 'export-failed', token: 4, error: { code: 'X', message: 'm' } }).exportState).toMatchObject({ kind: 'error' });
  });
  it('every selection change makes the export stale and resets it, so a late result cannot land', () => {
    const done = exported(toggled(designed(), plain.id));
    expect(done.exportState.kind).toBe('result');
    const idle = { exportState: { kind: 'idle' }, exportToken: 0 };
    expect(studioReducer(done, { type: 'case-toggled', caseId: plain.id })).toMatchObject(idle);
    expect(studioReducer(done, { type: 'case-reviewed', caseId: needsReview.id })).toMatchObject(idle);
    expect(studioReducer(done, { type: 'intentional-failure-toggled' })).toMatchObject(idle);
    expect(studioReducer(done, { type: 'operation-selected', operationId: 'getStation' })).toMatchObject(idle);
    expect(studioReducer(done, { type: 'design-category-toggled', category: 'negative' })).toMatchObject(idle);
    expect(studioReducer(done, { type: 'draft-changed', patch: { environmentId: 'charge-demo' } })).toMatchObject(idle);
    const inFlight = studioReducer(toggled(designed(), plain.id), { type: 'export-started', token: 4 });
    const changed = studioReducer(inFlight, { type: 'case-toggled', caseId: plain.id });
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
    design: { kind: 'result', response: generateResponse },
    run: { kind: 'result', run: runDetail },
    exportState: { kind: 'result', response: exportResponse },
    selectedCaseIds: ['tc_0123456789abcdef'],
  };

  it('starts on the overview', () => {
    expect(initialStudioState.ui).toEqual({ view: 'overview', responseTab: 'pretty', resultFilter: 'all' });
  });
  it.each(views)('view-changed to %s changes only ui.view', (view) => {
    const next = studioReducer(busy, { type: 'view-changed', view });
    expect(next).toEqual({ ...busy, ui: { ...busy.ui, view } });
    for (const key of ['activeCollection', 'draft', 'design', 'run', 'exportState', 'selectedCaseIds'] as const) expect(next[key]).toBe(busy[key]);
  });
  it('tab and filter actions change only ui; selection, send and run reset their own tab', () => {
    let state = studioReducer(busy, { type: 'view-changed', view: 'client' });
    state = studioReducer(state, { type: 'request-tab-changed', tab: 'auth' });
    state = studioReducer(state, { type: 'response-tab-changed', tab: 'raw' });
    state = studioReducer(state, { type: 'result-filter-changed', filter: 'failed' });
    expect(state.ui).toEqual({ view: 'client', requestTab: 'auth', responseTab: 'raw', resultFilter: 'failed' });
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
  it('activeEnvironment is the draft environment', () => {
    const environments: EnvironmentSummary[] = [{ id: 'e', label: 'E', status: 'enabled', verification: 'synthetic-fallback', mode: 'offline', allowedMethods: ['GET'] }];
    expect(activeEnvironment({ ...busy, environments })?.label).toBe('E');
    expect(activeEnvironment({ ...initialStudioState, environments })).toBeUndefined();
  });
});

describe('ai state', () => {
  const [needsReview, plain] = generateResponse.cases as [(typeof generateResponse.cases)[number], (typeof generateResponse.cases)[number]];
  const proposal = aiAssistResponse.proposedTests[0] as (typeof aiAssistResponse.proposedTests)[number];
  const selected = (): StudioState => {
    const base: StudioState = { ...initialStudioState, environments: envs, loadToken: 1 };
    const imported = studioReducer(base, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } });
    return studioReducer(imported, { type: 'operation-selected', operationId: 'getStation' });
  };
  const designed = (): StudioState => studioReducer(studioReducer(selected(), { type: 'design-started', token: 5 }), { type: 'design-succeeded', token: 5, response: generateResponse });
  const assisted = (s: StudioState = designed()): StudioState => studioReducer(studioReducer(s, { type: 'ai-assist-started', token: 7 }), { type: 'ai-assist-succeeded', token: 7, response: aiAssistResponse });
  const accepted = (s: StudioState = assisted()): StudioState => studioReducer(s, { type: 'ai-proposal-accepted', caseId: proposal.id });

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
  it('an assist result changes neither the selection, the review marks nor the accepted proposals', () => {
    const before = toggledOne(designed());
    const after = assisted(before);
    expect([after.selectedCaseIds, after.reviewedCaseIds, after.ai.acceptedProposals]).toEqual([before.selectedCaseIds, before.reviewedCaseIds, []]);
    expect(after.ai.assist).toEqual({ kind: 'result', result: aiAssistResponse });
  });
  function toggledOne(s: StudioState): StudioState {
    return studioReducer(s, { type: 'case-toggled', caseId: plain.id });
  }
  it('accepting selects the proposal but never marks it reviewed', () => {
    const next = accepted();
    expect(next.ai.acceptedProposals).toEqual([proposal]);
    expect(next.selectedCaseIds).toEqual([proposal.id]);
    expect(next.reviewedCaseIds).toEqual([]);
    expect(selectableCases(next).map((c) => c.id)).toEqual([...generateResponse.cases.map((c) => c.id), proposal.id]);
    expect(accepted(next)).toEqual(next);
  });
  it('accepting an id that is not in the current assist result is a no-op', () => {
    expect(studioReducer(assisted(), { type: 'ai-proposal-accepted', caseId: 'ai_ffffffffffffffff' })).toEqual(assisted());
    expect(studioReducer(designed(), { type: 'ai-proposal-accepted', caseId: proposal.id })).toEqual(designed());
  });
  it('the reviewed mark works on an accepted proposal, and the run request carries reviewed:false until then', () => {
    const next = accepted();
    expect(toRunRequest(next)?.cases).toEqual([{ ...proposal, reviewed: false }]);
    const reviewed = studioReducer(next, { type: 'case-reviewed', caseId: proposal.id });
    expect(reviewed.reviewedCaseIds).toEqual([proposal.id]);
    expect(toRunRequest(reviewed)?.cases).toEqual([{ ...proposal, reviewed: true }]);
    expect(toExportRequest(next)).toBeUndefined();
    expect(toExportRequest(reviewed)).toBeDefined();
  });
  it('case-toggled deselects an accepted proposal; the run request keeps design cases first', () => {
    const both = studioReducer(accepted(), { type: 'case-toggled', caseId: needsReview.id });
    expect(toRunRequest(both)?.cases.map((c) => c.id)).toEqual([needsReview.id, proposal.id]);
    expect(studioReducer(both, { type: 'case-toggled', caseId: proposal.id }).selectedCaseIds).toEqual([needsReview.id]);
  });
  it('without a design result the run request uses the active collection and the draft environment', () => {
    const request = toRunRequest(accepted(assisted(selected())));
    expect(request).toMatchObject({ collectionId: 'col_1', environmentId: 'charge-fallback', cases: [{ id: proposal.id, reviewed: false }] });
  });
  it('operation-selected, an environment change and a new import clear accepted proposals and AI results', () => {
    const dirty = accepted();
    const cleared = { ai: { preview: { kind: 'idle' }, assist: { kind: 'idle' }, acceptedProposals: [] }, selectedCaseIds: [] };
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
