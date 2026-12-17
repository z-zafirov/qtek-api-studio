import * as studioClient from '../api/studio-client.js';
import type { ApiOperation, StoredTestCase } from '@studio/contracts';
import { emptyFormFor, formFromStored, toChanges, toDraft, type CaseFormState, type CaseFormValues } from './case-form.js';
import { caseOrigin, scopeOperationCount, toBulkRequest, toRefs, toRunBatch, type PreflightSource } from './suite-state.js';
import type { StudioAction, StudioState } from './studio-state.js';

export interface SuiteEffectsDeps {
  dispatch: (action: StudioAction) => void;
  getState: () => StudioState;
  nextToken: () => number;
  client?: typeof studioClient;
}

export interface SuiteEffects {
  /** Lists the stored cases, then asks the backend preflight for the eligibility of all of them. Sends nothing upstream. */
  reloadSuite: () => Promise<void>;
  /** Every mutation ends here, so eligibility is always recomputed by the backend after any change. */
  afterMutation: (notice: string) => Promise<void>;
  /** Opens an empty create form prefilled from the spec (the given operation, else the first one). */
  openAdd: (operationId?: string) => void;
  openCase: (id: string, mode: 'edit' | 'view') => void;
  change: (patch: Partial<CaseFormValues>) => void;
  closeForm: () => void;
  /** `POST /tests/validate`; saves nothing. */
  check: () => Promise<void>;
  /** Create (`POST /tests`) or edit (`PATCH` with only the changes and `expectedRevision`). */
  save: () => Promise<void>;
  approve: () => Promise<void>;
  resetToGenerated: () => Promise<void>;
  /** Re-reads the open case into `initial` after a revision conflict; the typed values are kept. */
  reloadCase: () => Promise<void>;
  duplicate: (id: string) => Promise<void>;
  /** Deletes the stored definition only; it never executes the case's request. */
  remove: (id: string) => Promise<void>;
  /** Opens the generation dialog; `remaining` pre-scopes it to the operations a previous run deferred. */
  openGeneration: (remaining?: string[]) => void;
  /** One bulk request; generation never calls the API under test. Nothing is selected afterwards. */
  generate: () => Promise<void>;
  /** Run Selected: preflights the refs of the selected ids, then the dialog decides. Runs nothing. */
  preflightSelected: () => Promise<void>;
  /** Run All Eligible: preflights `kind: all`. Runs nothing. */
  preflightAll: () => Promise<void>;
  closePreflight: () => void;
  /** One explicit click, one batch: runs the dialog's current batch, advances it, then refreshes runs and the suite. */
  runBatch: () => Promise<void>;
  /** CH-07 demo: legacy single-operation generate, then an inline run of the cases that need no review. Uses no stored case. */
  runLegacyDemo: () => Promise<void>;
}

function formFor(c: StoredTestCase, mode: 'edit' | 'view', operation: ApiOperation | undefined): CaseFormState {
  const values = formFromStored(c, operation);
  return {
    mode,
    caseId: c.id,
    revision: c.revision,
    reviewStatus: c.reviewStatus,
    origin: caseOrigin(c),
    hasGeneratedBaseline: c.hasGeneratedBaseline,
    storedValid: c.validation.valid,
    initial: values,
    values,
    fieldErrors: {},
    issues: c.validation.issues,
    saving: false,
  };
}

export function createSuiteEffects(deps: SuiteEffectsDeps): SuiteEffects {
  const { dispatch, getState, nextToken } = deps;
  const client = deps.client ?? studioClient;

  let latestListToken = 0;
  const duplicating = new Set<string>();

  async function reloadSuite(): Promise<void> {
    const { activeCollection, workEnvironmentId } = getState();
    if (activeCollection === undefined || workEnvironmentId === '') return;
    const collectionId = activeCollection.id;
    const listToken = nextToken();
    latestListToken = listToken;
    dispatch({ type: 'cases-load-started', token: listToken });
    const list = await client.listTestCases({ collectionId, environmentId: workEnvironmentId });
    if (!list.ok) {
      dispatch({ type: 'cases-load-failed', token: listToken, error: list.error });
      return;
    }
    dispatch({ type: 'cases-loaded', token: listToken, response: list.data });
    // A newer reload owns the preflight; the superseded one stops here.
    if (latestListToken !== listToken) return;
    const token = nextToken();
    dispatch({ type: 'eligibility-started', token });
    const eligibility = await client.preflightTests({ collectionId, environmentId: workEnvironmentId, selection: { kind: 'all' } });
    dispatch(eligibility.ok ? { type: 'eligibility-loaded', token, response: eligibility.data } : { type: 'eligibility-failed', token, error: eligibility.error });
  }

  async function afterMutation(notice: string): Promise<void> {
    dispatch({ type: 'suite-notice', notice });
    await reloadSuite();
  }

  const storedCases = (): StoredTestCase[] => {
    const list = getState().suite.list;
    return list.kind === 'ok' ? list.response.testCases : [];
  };
  const operationOf = (id: string): ApiOperation | undefined => getState().activeCollection?.operations.find((o) => o.id === id);

  function openAdd(operationId?: string): void {
    const { activeCollection, workEnvironmentId, auth } = getState();
    const operation = activeCollection?.operations.find((o) => o.id === operationId) ?? activeCollection?.operations[0];
    if (operation === undefined) return;
    const values = emptyFormFor(operation, workEnvironmentId, auth.selectedProfileId);
    dispatch({ type: 'case-form-opened', form: { mode: 'create', initial: values, values, fieldErrors: {}, issues: [], saving: false } });
  }

  function openCase(id: string, mode: 'edit' | 'view'): void {
    const stored = storedCases().find((c) => c.id === id);
    if (stored !== undefined) dispatch({ type: 'case-form-opened', form: formFor(stored, mode, operationOf(stored.operationId)) });
  }

  const change = (patch: Partial<CaseFormValues>): void => dispatch({ type: 'case-form-changed', patch });
  const closeForm = (): void => dispatch({ type: 'case-form-closed' });

  /** The open form with its client-checked draft, or undefined after reporting the field errors. */
  function draftOfForm() {
    const { activeCollection, suite } = getState();
    const form = suite.caseForm;
    if (form === undefined || form.mode === 'view' || activeCollection === undefined) return undefined;
    const operation = operationOf(form.values.operationId);
    const draft = toDraft(activeCollection.id, form.values, operation);
    if (!draft.ok) {
      dispatch({ type: 'case-form-validated', issues: form.issues, fieldErrors: draft.fieldErrors });
      return undefined;
    }
    return { form, collectionId: activeCollection.id, operation, draft: draft.draft };
  }

  async function check(): Promise<void> {
    const ready = draftOfForm();
    if (ready === undefined) return;
    const r = await client.validateTestCase(ready.draft);
    dispatch(r.ok ? { type: 'case-form-validated', issues: r.data.validation.issues } : { type: 'case-form-save-failed', error: r.error });
  }

  async function save(): Promise<void> {
    const ready = draftOfForm();
    if (ready === undefined) return;
    const { form, collectionId, operation, draft } = ready;
    dispatch({ type: 'case-form-save-started' });
    if (form.mode === 'create' || form.caseId === undefined || form.revision === undefined) {
      const r = await client.createTestCase(draft);
      if (!r.ok) return void dispatch({ type: 'case-form-save-failed', error: r.error });
      dispatch({ type: 'case-form-closed' });
      return afterMutation(`Saved test definition '${r.data.testCase.name}'.`);
    }
    const changes = toChanges(form.initial, form.values, collectionId, operation);
    if (changes === undefined) {
      dispatch({ type: 'case-form-closed' });
      return afterMutation('No changes to save.');
    }
    const r = await client.updateTestCase(form.caseId, { expectedRevision: form.revision, changes });
    if (!r.ok) return void dispatch({ type: 'case-form-save-failed', error: r.error });
    dispatch({ type: 'case-form-closed' });
    return afterMutation(`Saved test definition '${r.data.testCase.name}' (rev ${r.data.testCase.revision}).`);
  }

  /** Approve and reset act on the stored revision the form was opened at. */
  async function revisionAction(kind: 'approve' | 'reset'): Promise<void> {
    const form = getState().suite.caseForm;
    if (form?.caseId === undefined || form.revision === undefined) return;
    dispatch({ type: 'case-form-save-started' });
    const req = { expectedRevision: form.revision };
    const r = kind === 'approve' ? await client.approveTestCase(form.caseId, req) : await client.resetTestCase(form.caseId, req);
    if (!r.ok) return void dispatch({ type: 'case-form-save-failed', error: r.error });
    dispatch({ type: 'case-form-closed' });
    const { name, revision } = r.data.testCase;
    return afterMutation(kind === 'approve' ? `Approved test definition '${name}' (rev ${revision}).` : `Reset test definition '${name}' to its generated version (rev ${revision}).`);
  }

  async function reloadCase(): Promise<void> {
    const form = getState().suite.caseForm;
    if (form?.caseId === undefined) return;
    const r = await client.getTestCase(form.caseId);
    if (!r.ok) return void dispatch({ type: 'case-form-save-failed', error: r.error });
    const fresh = formFor(r.data.testCase, form.mode === 'view' ? 'view' : 'edit', operationOf(r.data.testCase.operationId));
    dispatch({ type: 'case-form-opened', form: { ...fresh, values: form.values } });
  }

  async function duplicate(id: string): Promise<void> {
    const stored = storedCases().find((c) => c.id === id);
    if (stored === undefined || duplicating.has(id)) return;
    // One click, one copy: the source revision does not change, so the server would accept a second request.
    duplicating.add(id);
    const collectionId = getState().activeCollection?.id;
    try {
      const r = await client.duplicateTestCase(id, { expectedRevision: stored.revision });
      if (!r.ok) return dispatch({ type: 'suite-notice', notice: `Could not duplicate the test definition: ${r.error.message}` });
      await afterMutation(`Duplicated test definition '${stored.name}' as '${r.data.testCase.name}'.`);
      if (getState().activeCollection?.id === collectionId) dispatch({ type: 'case-form-opened', form: formFor(r.data.testCase, 'edit', operationOf(r.data.testCase.operationId)) });
    } finally {
      duplicating.delete(id);
    }
  }

  async function remove(id: string): Promise<void> {
    const stored = storedCases().find((c) => c.id === id);
    if (stored === undefined) return;
    const r = await client.deleteTestCase(id, stored.revision);
    if (!r.ok) return dispatch({ type: 'suite-notice', notice: `Could not delete the test definition: ${r.error.message}` });
    if (getState().suite.caseForm?.caseId === id) dispatch({ type: 'case-form-closed' });
    await afterMutation(`Deleted test definition '${stored.name}'. No API request was sent.`);
  }

  function openGeneration(remaining?: string[]): void {
    const { operationSelection, activeCollection } = getState();
    const selectedCount = activeCollection !== undefined && operationSelection.collectionId === activeCollection.id ? operationSelection.ids.length : 0;
    dispatch({ type: 'generation-dialog-toggled', open: true, selectedCount, ...(remaining === undefined ? {} : { remaining }) });
  }

  async function generate(): Promise<void> {
    const { activeCollection, workEnvironmentId, operationSelection, suite } = getState();
    if (activeCollection === undefined || workEnvironmentId === '' || suite.generation.run.kind === 'loading') return;
    const request = toBulkRequest(suite, {
      collectionId: activeCollection.id,
      environmentId: workEnvironmentId,
      selectedOperationIds: operationSelection.ids,
      selectionCollectionId: operationSelection.collectionId,
    });
    if (request === undefined) return;
    const token = nextToken();
    dispatch({ type: 'generation-started', token, operations: Math.min(suite.generation.form.maxOperations, scopeOperationCount(suite.generation.form, activeCollection, operationSelection.ids.length, suite.generation.remaining)) });
    const r = await client.bulkGenerateTests(request);
    if (!r.ok) return dispatch({ type: 'generation-failed', token, error: r.error });
    dispatch({ type: 'generation-succeeded', token, response: r.data });
    const { summary } = r.data;
    await afterMutation(`Generated ${summary.totalCases} test cases for ${summary.processed} operations (${summary.created} new). Nothing was selected and no API request was sent.`);
  }

  async function preflight(source: PreflightSource): Promise<void> {
    const { activeCollection, workEnvironmentId, suite, run } = getState();
    if (activeCollection === undefined || workEnvironmentId === '' || run.kind === 'loading') return;
    const selection =
      source === 'all-eligible' ? ({ kind: 'all' } as const) : ({ kind: 'refs', refs: toRefs(suite, suite.selectedCaseIds) } as const);
    if (selection.kind === 'refs' && selection.refs.length === 0) return;
    const token = nextToken();
    dispatch({ type: 'preflight-started', token, source });
    const r = await client.preflightTests({ collectionId: activeCollection.id, environmentId: workEnvironmentId, selection });
    dispatch(r.ok ? { type: 'preflight-loaded', token, response: r.data } : { type: 'preflight-failed', token, error: r.error });
  }

  async function runBatch(): Promise<void> {
    const state = getState();
    const request = toRunBatch(state.suite);
    if (request === undefined || state.run.kind === 'loading' || state.suite.preflight.kind !== 'ready') return;
    const preflightToken = state.suite.preflight.token;
    const token = nextToken();
    dispatch({ type: 'run-started', token });
    const r = await client.runStoredTests(request);
    if (!r.ok) return void dispatch({ type: 'run-failed', token, error: r.error });
    dispatch({ type: 'run-succeeded', token, run: r.data });
    // Only the run that is still the current one advances the plan it was built from.
    if (getState().runToken === token) {
      dispatch({ type: 'batch-advanced', token: preflightToken });
      // A single-run plan is finished: close the modal so the page is usable again.
      const after = getState().suite.preflight;
      if (after.kind === 'ready' && after.token === preflightToken && !after.response.batchPlan.required) dispatch({ type: 'preflight-closed' });
    }
    // The run list is read on demand by the reports view; this only confirms the run was stored.
    await client.listRuns();
    await reloadSuite();
  }

  async function runLegacyDemo(): Promise<void> {
    const { activeCollection, selectedOperationId, workEnvironmentId, legacyDemo, run } = getState();
    if (activeCollection === undefined || selectedOperationId === undefined || workEnvironmentId === '' || run.kind === 'loading') return;
    const token = nextToken();
    dispatch({ type: 'run-started', token });
    const generated = await client.generateTests({ collectionId: activeCollection.id, operationId: selectedOperationId, environmentId: workEnvironmentId, categories: ['positive'] });
    if (!generated.ok) return void dispatch({ type: 'run-failed', token, error: generated.error });
    const cases = generated.data.cases.filter((c) => !c.requiresReview).map((c) => ({ ...c, reviewed: false }));
    if (cases.length === 0) {
      return void dispatch({ type: 'run-failed', token, error: { code: 'NO_RUNNABLE_CASES', message: 'The generated demo cases all need review, so none can run inline.' } });
    }
    const r = await client.runTests({ collectionId: activeCollection.id, environmentId: workEnvironmentId, cases, includeIntentionalFailure: legacyDemo.includeIntentionalFailure });
    dispatch(r.ok ? { type: 'run-succeeded', token, run: r.data } : { type: 'run-failed', token, error: r.error });
  }

  return {
    reloadSuite,
    afterMutation,
    openAdd,
    openCase,
    change,
    closeForm,
    check,
    save,
    approve: () => revisionAction('approve'),
    resetToGenerated: () => revisionAction('reset'),
    reloadCase,
    duplicate,
    remove,
    openGeneration,
    generate,
    preflightSelected: () => preflight('selected'),
    preflightAll: () => preflight('all-eligible'),
    closePreflight: () => dispatch({ type: 'preflight-closed' }),
    runBatch,
    runLegacyDemo,
  };
}
