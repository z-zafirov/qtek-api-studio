import { describe, expect, it, vi } from 'vitest';
import { caseEligibility, caseListResponse, fixtureCollection, generateResponse, preflightResponse, runDetail, storedCase } from '../components/fixtures.js';
import type * as StudioClient from '../api/studio-client.js';
import { createSuiteEffects } from './suite-effects.js';
import { formFromStored } from './case-form.js';
import { initialStudioState, studioReducer, type StudioAction, type StudioState } from './studio-state.js';

const a = storedCase({ id: 'tcr_000000000000000a' });
const ready: StudioState = { ...initialStudioState, activeCollection: fixtureCollection, workEnvironmentId: 'charge-fallback' };

function harness(client: Partial<typeof StudioClient>, initial: StudioState = ready) {
  let state = initial;
  const actions: StudioAction[] = [];
  let tokens = 0;
  const effects = createSuiteEffects({
    dispatch: (action) => {
      actions.push(action);
      state = studioReducer(state, action);
    },
    getState: () => state,
    nextToken: () => (tokens += 1),
    client: client as typeof StudioClient,
  });
  return { actions, effects, current: () => state };
}

describe('suite effects', () => {
  it('reloadSuite lists then preflights kind all', async () => {
    const order: string[] = [];
    const listTestCases = vi.fn(async () => {
      order.push('list');
      return { ok: true as const, data: caseListResponse([a]) };
    });
    const preflightTests = vi.fn(async () => {
      order.push('preflight');
      return { ok: true as const, data: preflightResponse([caseEligibility(a)]) };
    });
    const { actions, effects } = harness({ listTestCases, preflightTests });
    await effects.reloadSuite();
    expect(order).toEqual(['list', 'preflight']);
    expect(listTestCases).toHaveBeenCalledWith({ collectionId: 'col_1', environmentId: 'charge-fallback' });
    expect(preflightTests).toHaveBeenCalledWith({ collectionId: 'col_1', environmentId: 'charge-fallback', selection: { kind: 'all' } });
    expect(actions.map((x) => x.type)).toEqual(['cases-load-started', 'cases-loaded', 'eligibility-started', 'eligibility-loaded']);
  });
  it('a failed list skips the preflight', async () => {
    const preflightTests = vi.fn();
    const { actions, effects } = harness({ listTestCases: async () => ({ ok: false as const, error: { code: 'X', message: 'm' } }), preflightTests });
    await effects.reloadSuite();
    expect(preflightTests).not.toHaveBeenCalled();
    expect(actions.map((x) => x.type)).toEqual(['cases-load-started', 'cases-load-failed']);
  });
  it('stale token results dropped', async () => {
    let release: (v: { ok: true; data: ReturnType<typeof caseListResponse> }) => void = () => undefined;
    const slow = new Promise<{ ok: true; data: ReturnType<typeof caseListResponse> }>((resolve) => (release = resolve));
    const preflightTests = vi.fn(async () => ({ ok: true as const, data: preflightResponse([]) }));
    const { actions, effects } = harness({ listTestCases: () => slow, preflightTests });
    const first = effects.reloadSuite();
    const second = effects.reloadSuite();
    release({ ok: true, data: caseListResponse([a]) });
    await Promise.all([first, second]);
    const state = actions.reduce(studioReducer, ready);
    expect(preflightTests).toHaveBeenCalledTimes(1);
    expect(state.suite.list.kind).toBe('ok');
  });
  it('afterMutation reloads and sets the notice', async () => {
    const { actions, effects } = harness({
      listTestCases: async () => ({ ok: true as const, data: caseListResponse([a]) }),
      preflightTests: async () => ({ ok: true as const, data: preflightResponse([caseEligibility(a)]) }),
    });
    await effects.afterMutation('Deleted test definition; no API request was sent');
    expect(actions[0]).toEqual({ type: 'suite-notice', notice: 'Deleted test definition; no API request was sent' });
    expect(actions.some((x) => x.type === 'eligibility-loaded')).toBe(true);
  });
  it('does nothing without a collection and environment', async () => {
    const listTestCases = vi.fn();
    const { actions, effects } = harness({ listTestCases }, initialStudioState);
    await effects.reloadSuite();
    expect(listTestCases).not.toHaveBeenCalled();
    expect(actions).toEqual([]);
  });
});

describe('case form effects', () => {
  const reload = {
    listTestCases: async () => ({ ok: true as const, data: caseListResponse([a]) }),
    preflightTests: async () => ({ ok: true as const, data: preflightResponse([caseEligibility(a)]) }),
  };
  const withCase = (over: Partial<typeof a> = {}): StudioState => ({
    ...ready,
    suite: { ...ready.suite, list: { kind: 'ok', response: caseListResponse([{ ...a, ...over }]) } },
  });

  it('openAdd prefills from the operation and opens a create form', () => {
    const { effects, current } = harness({}, ready);
    effects.openAdd('getStation');
    expect(current().suite.caseForm).toMatchObject({ mode: 'create', values: { operationId: 'getStation', environmentId: 'charge-fallback', pathParams: { stationId: 'fallback-station-001' } } });
  });
  it('save create posts the draft then reloads', async () => {
    const createTestCase = vi.fn(async () => ({ ok: true as const, data: { testCase: a } }));
    const { effects, actions, current } = harness({ createTestCase, ...reload }, ready);
    effects.openAdd('getStation');
    effects.change({ name: 'New one' });
    await effects.save();
    expect(createTestCase).toHaveBeenCalledWith(expect.objectContaining({ collectionId: 'col_1', operationId: 'getStation', name: 'New one' }));
    expect(current().suite.caseForm).toBeUndefined();
    expect(actions.some((x) => x.type === 'cases-loaded')).toBe(true);
    expect(current().suite.notice).toContain('Saved test definition');
  });
  it('save with a client error never calls the server', async () => {
    const createTestCase = vi.fn();
    const { effects, current } = harness({ createTestCase }, ready);
    effects.openAdd('getStation');
    await effects.save();
    expect(createTestCase).not.toHaveBeenCalled();
    expect(current().suite.caseForm?.fieldErrors['name']).toBeDefined();
  });
  it('save edit sends PATCH with expectedRevision and only changes', async () => {
    const updateTestCase = vi.fn(async () => ({ ok: true as const, data: { testCase: a } }));
    const { effects } = harness({ updateTestCase, ...reload }, withCase({ revision: 4 }));
    effects.openCase(a.id, 'edit');
    effects.change({ name: 'Renamed' });
    await effects.save();
    expect(updateTestCase).toHaveBeenCalledWith(a.id, { expectedRevision: 4, changes: { name: 'Renamed' } });
  });
  it('409 keeps form values and reload re-reads the case keeping values', async () => {
    const updateTestCase = vi.fn(async () => ({ ok: false as const, error: { code: 'REVISION_CONFLICT', message: 'changed' } }));
    const getTestCase = vi.fn(async () => ({ ok: true as const, data: { testCase: { ...a, revision: 7, name: 'Server name' } } }));
    const { effects, current } = harness({ updateTestCase, getTestCase }, withCase());
    effects.openCase(a.id, 'edit');
    effects.change({ name: 'Mine' });
    await effects.save();
    expect(current().suite.caseForm).toMatchObject({ saving: false, error: { code: 'REVISION_CONFLICT' }, values: { name: 'Mine' } });
    await effects.reloadCase();
    expect(current().suite.caseForm).toMatchObject({ revision: 7, values: { name: 'Mine' }, initial: { name: 'Server name' } });
    expect(current().suite.caseForm?.error).toBeUndefined();
  });
  it('check validates the draft without saving', async () => {
    const validateTestCase = vi.fn(async () => ({ ok: true as const, data: { validation: { valid: false, draft: false, issues: [{ severity: 'error' as const, code: 'missing-required' as const, path: 'request.queryParams.limit', message: 'req' }] } } }));
    const { effects, current } = harness({ validateTestCase }, ready);
    effects.openAdd('getStation');
    effects.change({ name: 'x' });
    await effects.check();
    expect(current().suite.caseForm?.fieldErrors).toEqual({ 'request.queryParams.limit': 'req' });
  });
  it('approve and reset send the revision then reload', async () => {
    const approveTestCase = vi.fn(async () => ({ ok: true as const, data: { testCase: a } }));
    const resetTestCase = vi.fn(async () => ({ ok: true as const, data: { testCase: a } }));
    const listTestCases = async () => ({ ok: true as const, data: caseListResponse([{ ...a, revision: 2 }]) });
    const { effects, current } = harness({ approveTestCase, resetTestCase, listTestCases, preflightTests: reload.preflightTests }, withCase({ revision: 2 }));
    effects.openCase(a.id, 'edit');
    await effects.approve();
    expect(approveTestCase).toHaveBeenCalledWith(a.id, { expectedRevision: 2 });
    expect(current().suite.notice).toContain('Approved');
    effects.openCase(a.id, 'edit');
    await effects.resetToGenerated();
    expect(resetTestCase).toHaveBeenCalledWith(a.id, { expectedRevision: 2 });
  });
  it('duplicate sends the revision then opens the copy in edit mode', async () => {
    const copy = { ...a, id: 'tcr_00000000000000cc' as const, name: 'Copy of A' };
    const duplicateTestCase = vi.fn(async () => ({ ok: true as const, data: { testCase: copy } }));
    const { effects, current } = harness(
      { duplicateTestCase, listTestCases: async () => ({ ok: true as const, data: caseListResponse([a, copy]) }), preflightTests: reload.preflightTests },
      withCase({ revision: 3 }),
    );
    await effects.duplicate(a.id);
    expect(duplicateTestCase).toHaveBeenCalledWith(a.id, { expectedRevision: 3 });
    expect(current().suite.caseForm).toMatchObject({ mode: 'edit', caseId: copy.id, values: formFromStored(copy) });
  });
  it('a double click duplicates once', async () => {
    const copy = { ...a, id: 'tcr_00000000000000cc' as const, name: 'Copy of A' };
    const duplicateTestCase = vi.fn(async () => ({ ok: true as const, data: { testCase: copy } }));
    const { effects } = harness(
      { duplicateTestCase, listTestCases: async () => ({ ok: true as const, data: caseListResponse([a, copy]) }), preflightTests: reload.preflightTests },
      withCase({ revision: 3 }),
    );
    await Promise.all([effects.duplicate(a.id), effects.duplicate(a.id)]);
    expect(duplicateTestCase).toHaveBeenCalledTimes(1);
  });
  it('delete calls DELETE /api/tests/:id only (spy sees no /requests/execute)', async () => {
    const deleteTestCase = vi.fn(async () => ({ ok: true as const, data: { id: a.id, revision: 5, deleted: true as const } }));
    const executeRequest = vi.fn();
    const runStoredTests = vi.fn();
    const { effects, current } = harness({ deleteTestCase, executeRequest, runStoredTests, ...reload }, withCase({ revision: 5, name: 'Case A' }));
    await effects.remove(a.id);
    expect(deleteTestCase).toHaveBeenCalledWith(a.id, 5);
    expect(executeRequest).not.toHaveBeenCalled();
    expect(runStoredTests).not.toHaveBeenCalled();
    expect(current().suite.notice).toBe("Deleted test definition 'Case A'. No API request was sent.");
  });
  it('a failed delete reports the error and does not claim success', async () => {
    const deleteTestCase = vi.fn(async () => ({ ok: false as const, error: { code: 'REVISION_CONFLICT', message: 'changed' } }));
    const { effects, current } = harness({ deleteTestCase }, withCase());
    await effects.remove(a.id);
    expect(current().suite.notice).toBe('Could not delete the test definition: changed');
  });
  describe('generate', () => {
    const response = { collectionId: 'col_1', operations: [], summary: { totalCases: 4, processed: 2, created: 4 } } as never;
    const open = (extra: Partial<StudioState> = {}): StudioState => studioReducer({ ...ready, ...extra }, { type: 'generation-dialog-toggled', open: true, selectedCount: 0 });
    it('posts the bulk request, stores the summary, then reloads the suite without selecting', async () => {
      const bulkGenerateTests = vi.fn(async () => ({ ok: true as const, data: response }));
      const listTestCases = vi.fn(reload.listTestCases);
      const { effects, current } = harness({ bulkGenerateTests, ...reload, listTestCases }, open());
      await effects.generate();
      expect(bulkGenerateTests).toHaveBeenCalledWith(expect.objectContaining({ collectionId: 'col_1', environmentId: 'charge-fallback', scope: { kind: 'collection' } }));
      expect(current().suite.generation.run).toEqual({ kind: 'ok', response });
      expect(current().suite.generation.open).toBe(false);
      expect(current().suite.selectedCaseIds).toEqual([]);
      expect(listTestCases).toHaveBeenCalled();
    });
    it('a failure keeps the dialog open and reloads nothing', async () => {
      const listTestCases = vi.fn();
      const bulkGenerateTests = vi.fn(async () => ({ ok: false as const, error: { code: 'VALIDATION_FAILED', message: 'bad' } }));
      const { effects, current } = harness({ bulkGenerateTests, listTestCases }, open());
      await effects.generate();
      expect(current().suite.generation).toMatchObject({ open: true, run: { kind: 'error', error: { message: 'bad' } } });
      expect(listTestCases).not.toHaveBeenCalled();
    });
    it('sends nothing when the scope is not valid', async () => {
      const bulkGenerateTests = vi.fn();
      const state = studioReducer(open(), { type: 'generation-form-changed', patch: { scope: 'selected' } });
      const { effects } = harness({ bulkGenerateTests }, state);
      await effects.generate();
      expect(bulkGenerateTests).not.toHaveBeenCalled();
    });
    it('generate remaining uses the remaining ids and leaves the operation selection alone', async () => {
      const bulkGenerateTests = vi.fn(async () => ({ ok: true as const, data: response }));
      const base = studioReducer({ ...ready }, { type: 'operations-toggled', ids: ['getStation'], selected: true });
      const { effects, current } = harness({ bulkGenerateTests, ...reload }, base);
      effects.openGeneration(['listSessions']);
      await effects.generate();
      expect(bulkGenerateTests).toHaveBeenCalledWith(expect.objectContaining({ scope: { kind: 'operations', operationIds: ['listSessions'] } }));
      expect(current().operationSelection.ids).toEqual(['getStation']);
    });
  });
});

describe('run effects', () => {
  const b = storedCase({ id: 'tcr_000000000000000b' });
  const withSuite = (selected: string[]): StudioState => ({
    ...ready,
    suite: { ...ready.suite, list: { kind: 'ok', response: caseListResponse([a, b]) }, selectedCaseIds: selected },
  });
  const reload = {
    listTestCases: async () => ({ ok: true as const, data: caseListResponse([a, b]) }),
  };

  it('Run Selected preflights refs of exactly the selected ids', async () => {
    const preflightTests = vi.fn(async () => ({ ok: true as const, data: preflightResponse([caseEligibility(b)]) }));
    const { effects, current } = harness({ preflightTests }, withSuite([b.id]));
    await effects.preflightSelected();
    expect(preflightTests).toHaveBeenCalledWith({ collectionId: 'col_1', environmentId: 'charge-fallback', selection: { kind: 'refs', refs: [{ id: b.id, revision: b.revision }] } });
    expect(current().suite.preflight).toMatchObject({ kind: 'ready', source: 'selected' });
  });
  it('Run All Eligible preflights kind all', async () => {
    const preflightTests = vi.fn(async () => ({ ok: true as const, data: preflightResponse([caseEligibility(a)]) }));
    const { effects, current } = harness({ preflightTests }, withSuite([b.id]));
    await effects.preflightAll();
    expect(preflightTests).toHaveBeenCalledWith({ collectionId: 'col_1', environmentId: 'charge-fallback', selection: { kind: 'all' } });
    expect(current().suite.preflight).toMatchObject({ kind: 'ready', source: 'all-eligible' });
  });
  it('a failed preflight reports the error and runs nothing', async () => {
    const runStoredTests = vi.fn();
    const { effects, current } = harness({ preflightTests: async () => ({ ok: false as const, error: { code: 'X', message: 'm' } }), runStoredTests }, withSuite([a.id]));
    await effects.preflightSelected();
    expect(current().suite.preflight.kind).toBe('error');
    expect(runStoredTests).not.toHaveBeenCalled();
  });
  it('no run request without an explicit run click', async () => {
    const runStoredTests = vi.fn();
    const { effects } = harness({ preflightTests: async () => ({ ok: true as const, data: preflightResponse([caseEligibility(a)]) }), runStoredTests }, withSuite([a.id]));
    await effects.preflightSelected();
    await effects.preflightAll();
    expect(runStoredTests).not.toHaveBeenCalled();
  });
  it('Run sends the current batch, advances it, refreshes the run list and the suite, and keeps the selection', async () => {
    const ea = caseEligibility(a);
    const runStoredTests = vi.fn(async () => ({ ok: true as const, data: runDetail }));
    const listRuns = vi.fn(async () => ({ ok: true as const, data: { runs: [], storage: 'in-memory' as const } }));
    const preflightTests = vi.fn(async () => ({ ok: true as const, data: preflightResponse([ea]) }));
    const { effects, current, actions } = harness({ ...reload, preflightTests, runStoredTests, listRuns }, withSuite([a.id]));
    await effects.preflightSelected();
    await effects.runBatch();
    expect(runStoredTests).toHaveBeenCalledWith({ collectionId: 'col_1', environmentId: 'charge-fallback', refs: [ea.ref], confirmedStateChanges: [] });
    expect(actions.map((x) => x.type)).toEqual(expect.arrayContaining(['run-started', 'run-succeeded', 'batch-advanced', 'cases-loaded']));
    expect(current().run).toEqual({ kind: 'result', run: runDetail });
    expect(current().suite.selectedCaseIds).toEqual([a.id]);
    expect(listRuns).toHaveBeenCalled();
  });
  it('an unbatched run closes the preflight, so a second click sends nothing', async () => {
    const runStoredTests = vi.fn(async () => ({ ok: true as const, data: runDetail }));
    const preflightTests = vi.fn(async () => ({ ok: true as const, data: preflightResponse([caseEligibility(a)]) }));
    const { effects, current } = harness({ ...reload, preflightTests, runStoredTests, listRuns: async () => ({ ok: true as const, data: { runs: [], storage: 'in-memory' as const } }) }, withSuite([a.id]));
    await effects.preflightSelected();
    await effects.runBatch();
    expect(current().suite.preflight.kind).toBe('idle');
    await effects.runBatch();
    expect(runStoredTests).toHaveBeenCalledTimes(1);
  });
  it('a run finishing after its preflight was closed leaves the plan closed', async () => {
    let finish: (v: { ok: true; data: typeof runDetail }) => void = () => undefined;
    const pending = new Promise<{ ok: true; data: typeof runDetail }>((resolve) => (finish = resolve));
    const preflightTests = vi.fn(async () => ({ ok: true as const, data: preflightResponse([caseEligibility(a)]) }));
    const { effects, current } = harness({ ...reload, preflightTests, runStoredTests: () => pending, listRuns: async () => ({ ok: true as const, data: { runs: [], storage: 'in-memory' as const } }) }, withSuite([a.id]));
    await effects.preflightSelected();
    const running = effects.runBatch();
    effects.closePreflight();
    await effects.preflightAll();
    expect(current().suite.preflight.kind).toBe('idle');
    finish({ ok: true, data: runDetail });
    await running;
    expect(current().suite.preflight.kind).toBe('idle');
  });
  it('a failed run keeps the batch and reports the error', async () => {
    const preflightTests = vi.fn(async () => ({ ok: true as const, data: preflightResponse([caseEligibility(a)]) }));
    const { effects, current } = harness({ preflightTests, runStoredTests: async () => ({ ok: false as const, error: { code: 'RUN_IN_PROGRESS', message: 'busy' } }) }, withSuite([a.id]));
    await effects.preflightSelected();
    await effects.runBatch();
    expect(current().run).toMatchObject({ kind: 'error' });
    expect(current().suite.preflight).toMatchObject({ kind: 'ready', nextBatch: 0 });
  });
});

describe('legacy demo effect', () => {
  it('generates the active operation positive-only then runs the cases that need no review with includeIntentionalFailure', async () => {
    const noReview = { ...generateResponse, cases: generateResponse.cases.map((c) => ({ ...c, requiresReview: false })) };
    const generateTests = vi.fn(async () => ({ ok: true as const, data: noReview }));
    const runTests = vi.fn(async () => ({ ok: true as const, data: runDetail }));
    const state: StudioState = { ...ready, selectedOperationId: 'getStation', legacyDemo: { includeIntentionalFailure: true } };
    const { effects, current } = harness({ generateTests, runTests }, state);
    await effects.runLegacyDemo();
    expect(generateTests).toHaveBeenCalledWith(expect.objectContaining({ collectionId: 'col_1', operationId: 'getStation', environmentId: 'charge-fallback', categories: ['positive'] }));
    expect(runTests).toHaveBeenCalledWith(expect.objectContaining({ includeIntentionalFailure: true }));
    expect(current().run.kind).toBe('result');
  });
  it('reports an error instead of running when no generated case is runnable without review', async () => {
    const runTests = vi.fn();
    const state: StudioState = { ...ready, selectedOperationId: 'getStation' };
    const { effects, current } = harness({ generateTests: async () => ({ ok: true as const, data: { ...generateResponse, cases: generateResponse.cases.map((c) => ({ ...c, requiresReview: true })) } }), runTests }, state);
    await effects.runLegacyDemo();
    expect(runTests).not.toHaveBeenCalled();
    expect(current().run).toMatchObject({ kind: 'error' });
  });
});
