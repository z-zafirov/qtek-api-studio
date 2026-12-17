import { describe, expect, it } from 'vitest';
import { caseEligibility, caseListResponse, fixtureCollection, getStation, preflightResponse, storedCase } from '../components/fixtures.js';
import { emptyFormFor, type CaseFormState } from './case-form.js';
import {
  allCaseIds,
  caseOrigin,
  eligibleCaseIds,
  expectedStatus,
  filteredCases,
  groupByOperation,
  initialSuiteState,
  selectionSummary,
  suiteReducer,
  toBulkRequest,
  toRefs,
  toRunBatch,
  caseEligibility as eligibilityOf,
  type SuiteAction,
  type SuiteState,
} from './suite-state.js';
import { initialStudioState, studioReducer } from './studio-state.js';

const a = storedCase({ id: 'tcr_000000000000000a', name: 'Alpha', reviewStatus: 'approved' });
const b = storedCase({ id: 'tcr_000000000000000b', name: 'Bravo', category: 'negative', origin: 'manual', generation: null });
const c = storedCase({ id: 'tcr_000000000000000c', name: 'Charlie', operationId: 'listSessions', modified: true });
const cases = [a, b, c];

const run = (state: SuiteState, ...actions: SuiteAction[]): SuiteState => actions.reduce(suiteReducer, state);
const loaded = (): SuiteState =>
  run(
    initialSuiteState,
    { type: 'cases-load-started', token: 1 },
    { type: 'cases-loaded', token: 1, response: caseListResponse(cases) },
    { type: 'eligibility-started', token: 2 },
    {
      type: 'eligibility-loaded',
      token: 2,
      response: preflightResponse([
        caseEligibility(a, { executable: false, buckets: ['auth-blocked'], reasons: [{ reason: 'credential-missing', message: 'no credential' }] }),
        caseEligibility(b),
        caseEligibility(c, { needsConfirmation: true }),
      ]),
    },
  );

describe('suite selection', () => {
  it('Select All selects every stored case, including filtered-out ones', () => {
    const s = run(loaded(), { type: 'case-filter-changed', patch: { text: 'alpha' } });
    expect(filteredCases(s)).toHaveLength(1);
    const all = run(s, { type: 'cases-toggled', ids: allCaseIds(s), selected: true });
    expect(all.selectedCaseIds).toEqual(cases.map((x) => x.id));
  });
  it('Select Filtered selects only matching', () => {
    const s = run(loaded(), { type: 'case-filter-changed', patch: { categories: ['negative'] } });
    const picked = run(s, { type: 'cases-toggled', ids: filteredCases(s).map((x) => x.id), selected: true });
    expect(picked.selectedCaseIds).toEqual([b.id]);
  });
  it('Select Eligible uses backend eligibility, not reviewStatus on the client', () => {
    const s = loaded();
    expect(a.reviewStatus).toBe('approved');
    expect(eligibleCaseIds(s)).toEqual([b.id, c.id]);
    expect(eligibilityOf(s, a.id)).toBe('auth-blocked');
    expect(eligibilityOf(s, c.id)).toBe('needs-confirmation');
  });
  it('Deselect All empties', () => {
    const s = run(loaded(), { type: 'cases-toggled', ids: allCaseIds(loaded()), selected: true }, { type: 'case-selection-cleared' });
    expect(s.selectedCaseIds).toEqual([]);
  });
  it('cases-loaded prunes deleted ids and never auto-selects', () => {
    const picked = run(loaded(), { type: 'cases-toggled', ids: [a.id, b.id], selected: true });
    const after = run(picked, { type: 'cases-load-started', token: 3 }, { type: 'cases-loaded', token: 3, response: caseListResponse([a, c]) });
    expect(after.selectedCaseIds).toEqual([a.id]);
    expect(after.prunedCases).toBe(1);
    const fresh = run(initialSuiteState, { type: 'cases-load-started', token: 1 }, { type: 'cases-loaded', token: 1, response: caseListResponse(cases) });
    expect(fresh.selectedCaseIds).toEqual([]);
  });
  it('drops list and eligibility results carrying a stale token', () => {
    const s = run(loaded(), { type: 'cases-load-started', token: 5 }, { type: 'cases-loaded', token: 4, response: caseListResponse([]) });
    expect(s.list.kind).toBe('loading');
    const e = run(loaded(), { type: 'eligibility-started', token: 7 }, { type: 'eligibility-failed', token: 6, error: { code: 'X', message: 'x' } });
    expect(e.eligibility.kind).toBe('loading');
  });
  it('summary counts match preflight buckets for the selection', () => {
    const s = run(loaded(), { type: 'cases-toggled', ids: [a.id, b.id], selected: true });
    expect(selectionSummary(s)).toMatchObject({ total: 3, selected: 2, executable: 1, authBlocked: 1, reviewRequired: 0, unknown: 0, scope: 'selection' });
    const whole = selectionSummary(loaded());
    expect(whole).toMatchObject({ selected: 0, executable: 2, authBlocked: 1, scope: 'whole collection' });
  });
  it('revision mismatch makes eligibility unknown', () => {
    const s = run(loaded(), { type: 'cases-load-started', token: 9 }, { type: 'cases-loaded', token: 9, response: caseListResponse([{ ...b, revision: 2 }]) });
    expect(eligibilityOf(s, b.id)).toBe('unknown');
    expect(eligibleCaseIds(s)).toEqual([]);
    expect(selectionSummary(run(s, { type: 'cases-toggled', ids: [b.id], selected: true })).unknown).toBe(1);
  });
  it('environment change clears selection', () => {
    const base = studioReducer({ ...initialStudioState, workEnvironmentId: 'charge-fallback' }, { type: 'cases-toggled', ids: [], selected: true });
    const withCases = { ...base, suite: { ...loaded(), selectedCaseIds: [a.id] } };
    const next = studioReducer(withCases, { type: 'work-environment-changed', environmentId: 'charge-demo' });
    expect(next.suite.selectedCaseIds).toEqual([]);
    expect(next.suite.list.kind).toBe('idle');
  });
});

describe('suite selectors', () => {
  it('caseOrigin, toRefs and expectedStatus', () => {
    expect([a, b, c].map(caseOrigin)).toEqual(['generated', 'manual', 'modified']);
    expect(toRefs(loaded(), [b.id, 'tcr_ffffffffffffffff'])).toEqual([{ id: b.id, revision: 1 }]);
    expect(expectedStatus(a)).toBe(200);
    expect(expectedStatus({ ...a, assertions: [] })).toBeUndefined();
  });
  it('groups by operation in collection order, unknown operations last', () => {
    const ghost = storedCase({ id: 'tcr_000000000000000d', operationId: 'gone' });
    const groups = groupByOperation([ghost, c, a, b], fixtureCollection);
    expect(groups.map((g) => g.operation?.id)).toEqual(['getStation', 'listSessions', undefined]);
    expect(groups[0]?.cases.map((x) => x.id)).toEqual([a.id, b.id]);
  });
  it('filters by operation, origin, review status and eligibility', () => {
    const s = loaded();
    const pick = (patch: Partial<SuiteState['filters']>): string[] => filteredCases(run(s, { type: 'case-filter-changed', patch })).map((x) => x.id);
    expect(pick({ operationId: 'listSessions' })).toEqual([c.id]);
    expect(pick({ origins: ['manual'] })).toEqual([b.id]);
    expect(pick({ reviewStatuses: ['approved'] })).toEqual([a.id]);
    expect(pick({ eligibility: ['auth-blocked'] })).toEqual([a.id]);
    expect(filteredCases(run(s, { type: 'case-filter-changed', patch: { methods: ['POST'] } }), fixtureCollection)).toEqual([]);
  });
  it('collapses and expands an operation group', () => {
    const s = run(initialSuiteState, { type: 'operation-group-collapsed', operationId: 'x' });
    expect(s.collapsedOperations).toEqual(['x']);
    expect(run(s, { type: 'operation-group-collapsed', operationId: 'x' }).collapsedOperations).toEqual([]);
  });
});

describe('case form slice', () => {
  const values = emptyFormFor(getStation, 'charge-fallback', '');
  const form: CaseFormState = { mode: 'create', initial: values, values, fieldErrors: {}, issues: [], saving: false };
  it('opens, patches values and closes; unsaved input stays until closed', () => {
    let s = suiteReducer(initialSuiteState, { type: 'case-form-opened', form });
    s = suiteReducer(s, { type: 'case-form-changed', patch: { name: 'typed' } });
    expect(s.caseForm?.values.name).toBe('typed');
    expect(s.caseForm?.initial.name).toBe('');
    s = suiteReducer(s, { type: 'cases-load-started', token: 1 });
    expect(s.caseForm?.values.name).toBe('typed');
    expect(suiteReducer(s, { type: 'case-form-closed' }).caseForm).toBeUndefined();
  });
  it('view mode ignores edits', () => {
    const s = suiteReducer(initialSuiteState, { type: 'case-form-opened', form: { ...form, mode: 'view' } });
    expect(suiteReducer(s, { type: 'case-form-changed', patch: { name: 'x' } }).caseForm?.values.name).toBe('');
  });
  it('validated keeps issues and maps blocking ones to field errors', () => {
    const issues = [
      { severity: 'error' as const, code: 'missing-required' as const, path: 'request.queryParams.limit', message: 'required' },
      { severity: 'intentional-invalid' as const, code: 'violates-constraint' as const, path: 'request.queryParams.page', message: 'ok' },
    ];
    const s = suiteReducer(suiteReducer(initialSuiteState, { type: 'case-form-opened', form }), { type: 'case-form-validated', issues });
    expect(s.caseForm?.issues).toEqual(issues);
    expect(s.caseForm?.fieldErrors).toEqual({ 'request.queryParams.limit': 'required' });
  });
  it('save started and failed keep the values and surface details', () => {
    let s = suiteReducer(initialSuiteState, { type: 'case-form-opened', form });
    s = suiteReducer(s, { type: 'case-form-changed', patch: { name: 'kept' } });
    s = suiteReducer(s, { type: 'case-form-save-started' });
    expect(s.caseForm?.saving).toBe(true);
    s = suiteReducer(s, { type: 'case-form-save-failed', error: { code: 'VALIDATION_FAILED', message: 'm', details: [{ path: 'name', message: 'taken' }] } });
    expect(s.caseForm).toMatchObject({ saving: false, values: { name: 'kept' }, fieldErrors: { name: 'taken' }, error: { code: 'VALIDATION_FAILED' } });
  });
  it('actions without an open form are ignored', () => {
    expect(suiteReducer(initialSuiteState, { type: 'case-form-save-started' })).toBe(initialSuiteState);
  });
});

describe('generation slice', () => {
  const ctx = { collectionId: 'col_1', environmentId: 'charge-fallback', selectedOperationIds: ['getStation'], selectionCollectionId: 'col_1' };
  it('defaults: collection scope, all categories, server maxima, merge', () => {
    expect(initialSuiteState.generation.form).toEqual({ scope: 'collection', tag: '', categories: ['positive', 'negative', 'boundary', 'pairwise'], maxOperations: 100, maxCases: 500, mergeMode: 'merge' });
    expect(initialSuiteState.generation.open).toBe(false);
  });
  it('opening with selected operations defaults to selected scope; remaining overrides', () => {
    const open = run(initialSuiteState, { type: 'generation-dialog-toggled', open: true, selectedCount: 2 });
    expect(open.generation).toMatchObject({ open: true, form: { scope: 'selected' } });
    const none = run(initialSuiteState, { type: 'generation-dialog-toggled', open: true, selectedCount: 0 });
    expect(none.generation.form.scope).toBe('collection');
    const rem = run(initialSuiteState, { type: 'generation-dialog-toggled', open: true, selectedCount: 0, remaining: ['x', 'y'] });
    expect(rem.generation).toMatchObject({ remaining: ['x', 'y'], form: { scope: 'selected' } });
    expect(run(rem, { type: 'generation-dialog-toggled', open: false }).generation.remaining).toBeUndefined();
  });
  it('limits clamp to 1..server maxima', () => {
    const s = run(initialSuiteState, { type: 'generation-form-changed', patch: { maxOperations: 9999, maxCases: 0 } });
    expect(s.generation.form).toMatchObject({ maxOperations: 100, maxCases: 1 });
    expect(run(s, { type: 'generation-form-changed', patch: { maxOperations: Number.NaN } }).generation.form.maxOperations).toBe(100);
  });
  it('scope builds operations/tag/collection request', () => {
    const base = (patch: Parameters<typeof toBulkRequest>[0]['generation']['form'] extends infer F ? Partial<F> : never): SuiteState => run(initialSuiteState, { type: 'generation-form-changed', patch });
    expect(toBulkRequest(base({ scope: 'collection' }), ctx)).toMatchObject({ scope: { kind: 'collection' }, categories: ['positive', 'negative', 'boundary', 'pairwise'], limits: { maxOperations: 100, maxCases: 500 }, mergeMode: 'merge' });
    expect(toBulkRequest(base({ scope: 'selected' }), ctx)?.scope).toEqual({ kind: 'operations', operationIds: ['getStation'] });
    expect(toBulkRequest(base({ scope: 'tag', tag: 'stations' }), ctx)?.scope).toEqual({ kind: 'tag', tag: 'stations' });
    expect(toBulkRequest(base({ scope: 'tag', tag: '' }), ctx)).toBeUndefined();
    expect(toBulkRequest(base({ scope: 'collection', categories: [] }), ctx)).toBeUndefined();
  });
  it('toBulkRequest never mixes collections', () => {
    const s = run(initialSuiteState, { type: 'generation-form-changed', patch: { scope: 'selected' } });
    expect(toBulkRequest(s, { ...ctx, selectionCollectionId: 'col_other' })).toBeUndefined();
    expect(toBulkRequest(s, { ...ctx, selectedOperationIds: [] })).toBeUndefined();
    const rem = run(s, { type: 'generation-dialog-toggled', open: true, selectedCount: 0, remaining: ['listSessions'] });
    expect(toBulkRequest(rem, { ...ctx, selectedOperationIds: [], selectionCollectionId: 'col_other' })?.scope).toEqual({ kind: 'operations', operationIds: ['listSessions'] });
  });
  it('drops a stale generation result by token', () => {
    const response = { collectionId: 'col_1' } as never;
    const s = run(initialSuiteState, { type: 'generation-started', token: 2, operations: 5 });
    expect(s.generation.run).toEqual({ kind: 'loading', token: 2, operations: 5 });
    expect(run(s, { type: 'generation-succeeded', token: 1, response }).generation.run.kind).toBe('loading');
    expect(run(s, { type: 'generation-failed', token: 1, error: { code: 'X', message: 'm' } }).generation.run.kind).toBe('loading');
    expect(run(s, { type: 'generation-failed', token: 2, error: { code: 'X', message: 'm' } }).generation.run.kind).toBe('error');
  });
  it('generation success does not select cases and closes the dialog', () => {
    const open = run(loaded(), { type: 'generation-dialog-toggled', open: true, selectedCount: 0 }, { type: 'generation-started', token: 3, operations: 2 });
    const done = run(open, { type: 'generation-succeeded', token: 3, response: { collectionId: 'col_1' } as never });
    expect(done.selectedCaseIds).toEqual([]);
    expect(done.generation).toMatchObject({ open: false, run: { kind: 'ok' } });
  });
});

describe('run batches', () => {
  const ids = Array.from({ length: 45 }, (_, i) => `tcr_${i.toString(16).padStart(16, '0')}`);
  const many = ids.map((id) => storedCase({ id }));
  const elig = many.map((m, i) => caseEligibility(m, i === 0 ? { needsConfirmation: true, stateChanging: true } : {}));
  const refs = elig.map((e) => e.ref);
  const planned = { ...preflightResponse(elig), batchPlan: { required: true, batchSize: 20 as const, batches: [refs.slice(0, 20), refs.slice(20, 40), refs.slice(40)], message: '45 eligible' } };
  const ready = (state: SuiteState = initialSuiteState): SuiteState =>
    run(state, { type: 'preflight-started', token: 1, source: 'all-eligible' }, { type: 'preflight-loaded', token: 1, response: planned });

  it('toRunBatch takes batch nextBatch only', () => {
    const s = ready();
    expect(toRunBatch(s)?.refs).toEqual(refs.slice(0, 20));
    expect(toRunBatch(run(s, { type: 'batch-advanced', token: 1 }))?.refs).toEqual(refs.slice(20, 40));
  });
  it('uses eligibleRefs when no batching is required', () => {
    const one = preflightResponse([caseEligibility(a)]);
    const s = run(initialSuiteState, { type: 'preflight-started', token: 1, source: 'selected' }, { type: 'preflight-loaded', token: 1, response: one });
    expect(toRunBatch(s)).toMatchObject({ collectionId: 'col_1', environmentId: 'charge-fallback', refs: one.eligibleRefs, confirmedStateChanges: [] });
    expect(toRunBatch(run(s, { type: 'batch-advanced', token: 1 }))).toBeUndefined();
  });
  it('confirmedStateChanges only confirmed refs of this batch', () => {
    const key = `${refs[0]?.id}@${refs[0]?.revision}`;
    const s = run(ready(), { type: 'state-change-confirmed', refKey: key, confirmed: true });
    expect(toRunBatch(s)?.confirmedStateChanges).toEqual([refs[0]]);
    expect(toRunBatch(run(s, { type: 'batch-advanced', token: 1 }))?.confirmedStateChanges).toEqual([]);
    expect(toRunBatch(run(s, { type: 'state-change-confirmed', refKey: key, confirmed: false }))?.confirmedStateChanges).toEqual([]);
    expect(toRunBatch(run(ready(), { type: 'state-change-confirm-all', confirmed: true }))?.confirmedStateChanges).toEqual([refs[0]]);
  });
  it('unconfirmed state-changing refs are still sent (server reports them blocked)', () => {
    expect(toRunBatch(ready())?.refs).toContainEqual(refs[0]);
    expect(toRunBatch(ready())?.confirmedStateChanges).toEqual([]);
  });
  it('run success advances batch and keeps selection', () => {
    const s = ready({ ...loaded(), selectedCaseIds: [a.id] });
    const after = run(s, { type: 'batch-advanced', token: 1 });
    expect(after.selectedCaseIds).toEqual([a.id]);
    expect(after.preflight).toMatchObject({ kind: 'ready', nextBatch: 1 });
  });
  it('ignores batch-advanced from a replaced preflight', () => {
    const s = run(ready(), { type: 'preflight-started', token: 2, source: 'all-eligible' }, { type: 'preflight-loaded', token: 2, response: planned });
    expect(run(s, { type: 'batch-advanced', token: 1 }).preflight).toMatchObject({ kind: 'ready', token: 2, nextBatch: 0 });
  });
  it('drops a stale preflight result and closes to idle', () => {
    const s = run(initialSuiteState, { type: 'preflight-started', token: 2, source: 'selected' });
    expect(run(s, { type: 'preflight-loaded', token: 1, response: planned }).preflight.kind).toBe('loading');
    expect(run(s, { type: 'preflight-failed', token: 2, error: { code: 'X', message: 'm' } }).preflight.kind).toBe('error');
    expect(run(ready(), { type: 'preflight-closed' }).preflight).toEqual({ kind: 'idle' });
  });
});
