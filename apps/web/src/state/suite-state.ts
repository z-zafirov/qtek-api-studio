import {
  MAX_CASES_PER_GENERATION,
  MAX_OPERATIONS_PER_GENERATION,
  type ApiCollection,
  type ApiOperation,
  type BulkGenerateTestsRequest,
  type BulkGenerateTestsResponse,
  type EligibilityBucket,
  type HttpMethod,
  type PreflightResponse,
  type RunStoredTestsRequest,
  type ReviewStatus,
  type StoredTestCase,
  type TestCaseIssue,
  type TestCaseListResponse,
  type TestCaseRef,
  type TestCategory,
} from '@studio/contracts';
import type { ClientError } from '../api/studio-client.js';
import { fieldErrorsFrom, type CaseFormState, type CaseFormValues } from './case-form.js';
import { deselectIds, pruneIds, selectIds } from './selection.js';

export type CaseOriginView = 'manual' | 'generated' | 'modified';
export type EligibilityView = 'executable' | 'needs-confirmation' | EligibilityBucket | 'unknown';

export interface CaseFilters {
  text: string;
  operationId: string | '';
  methods: HttpMethod[];
  categories: TestCategory[];
  origins: CaseOriginView[];
  reviewStatuses: ReviewStatus[];
  eligibility: EligibilityView[];
}

export interface GenerationForm {
  scope: 'selected' | 'tag' | 'collection';
  tag: string;
  categories: TestCategory[];
  maxOperations: number;
  maxCases: number;
  mergeMode: 'merge' | 'replace-generated';
}

export interface GenerationState {
  form: GenerationForm;
  open: boolean;
  /** The operations a "Generate remaining" click asks for; the operation selection itself is never overwritten. */
  remaining?: string[];
  run:
    | { kind: 'idle' }
    | { kind: 'loading'; token: number; operations: number }
    | { kind: 'ok'; response: BulkGenerateTestsResponse }
    | { kind: 'error'; error: ClientError };
}

export const GENERATION_CATEGORIES: readonly TestCategory[] = ['positive', 'negative', 'boundary', 'pairwise'];

export type PreflightSource = 'selected' | 'all-eligible';

export type PreflightState =
  | { kind: 'idle' }
  | { kind: 'loading'; token: number; source: PreflightSource }
  /** `confirmed` holds `${id}@${revision}` keys; `nextBatch` is the index of the batch the next click runs. */
  | { kind: 'ready'; token: number; source: PreflightSource; response: PreflightResponse; confirmed: string[]; nextBatch: number }
  | { kind: 'error'; error: ClientError };

export const refKey = (ref: TestCaseRef): string => `${ref.id}@${ref.revision}`;

export interface SuiteState {
  list:
    | { kind: 'idle' }
    | { kind: 'loading'; token: number }
    | { kind: 'ok'; response: TestCaseListResponse }
    | { kind: 'error'; error: ClientError };
  eligibility:
    | { kind: 'idle' }
    | { kind: 'loading'; token: number }
    | { kind: 'ok'; response: PreflightResponse }
    | { kind: 'error'; error: ClientError };
  filters: CaseFilters;
  /** `tcr_` ids, scoped to the suite's collection. */
  selectedCaseIds: string[];
  prunedCases: number;
  collapsedOperations: string[];
  /** Last action outcome, e.g. "Deleted test definition …; no API request was sent". */
  notice?: string;
  /** The Add/Edit/View drawer; kept here so unsaved input survives view switches and theme changes. */
  caseForm?: CaseFormState;
  generation: GenerationState;
  preflight: PreflightState;
}

export type SuiteAction =
  | { type: 'cases-load-started'; token: number }
  | { type: 'cases-loaded'; token: number; response: TestCaseListResponse }
  | { type: 'cases-load-failed'; token: number; error: ClientError }
  | { type: 'eligibility-started'; token: number }
  | { type: 'eligibility-loaded'; token: number; response: PreflightResponse }
  | { type: 'eligibility-failed'; token: number; error: ClientError }
  | { type: 'case-filter-changed'; patch: Partial<CaseFilters> }
  | { type: 'cases-toggled'; ids: string[]; selected: boolean }
  | { type: 'case-selection-cleared' }
  | { type: 'operation-group-collapsed'; operationId: string }
  | { type: 'suite-notice'; notice: string | undefined }
  | { type: 'case-form-opened'; form: CaseFormState }
  | { type: 'case-form-changed'; patch: Partial<CaseFormValues> }
  | { type: 'case-form-validated'; issues: TestCaseIssue[]; fieldErrors?: Record<string, string> }
  | { type: 'case-form-save-started' }
  | { type: 'case-form-save-failed'; error: ClientError }
  | { type: 'case-form-closed' }
  | { type: 'generation-dialog-toggled'; open: boolean; selectedCount?: number; remaining?: string[] }
  | { type: 'generation-form-changed'; patch: Partial<GenerationForm> }
  | { type: 'generation-started'; token: number; operations: number }
  | { type: 'generation-succeeded'; token: number; response: BulkGenerateTestsResponse }
  | { type: 'generation-failed'; token: number; error: ClientError }
  | { type: 'preflight-started'; token: number; source: PreflightSource }
  | { type: 'preflight-loaded'; token: number; response: PreflightResponse }
  | { type: 'preflight-failed'; token: number; error: ClientError }
  | { type: 'state-change-confirmed'; refKey: string; confirmed: boolean }
  | { type: 'state-change-confirm-all'; confirmed: boolean }
  | { type: 'preflight-closed' }
  /** `token` is the preflight the run was built from; a replaced or closed preflight ignores it. */
  | { type: 'batch-advanced'; token: number };

export const emptyFilters: CaseFilters = { text: '', operationId: '', methods: [], categories: [], origins: [], reviewStatuses: [], eligibility: [] };

export const initialSuiteState: SuiteState = {
  list: { kind: 'idle' },
  eligibility: { kind: 'idle' },
  filters: emptyFilters,
  selectedCaseIds: [],
  prunedCases: 0,
  collapsedOperations: [],
  generation: {
    form: { scope: 'collection', tag: '', categories: [...GENERATION_CATEGORIES], maxOperations: MAX_OPERATIONS_PER_GENERATION, maxCases: MAX_CASES_PER_GENERATION, mergeMode: 'merge' },
    open: false,
    run: { kind: 'idle' },
  },
  preflight: { kind: 'idle' },
};

const clamp = (n: number, max: number): number => (Number.isFinite(n) ? Math.min(max, Math.max(1, Math.trunc(n))) : max);

function generationReducer(g: GenerationState, action: SuiteAction): GenerationState {
  switch (action.type) {
    case 'generation-dialog-toggled': {
      // `remaining` belongs to one opening of the dialog, so every toggle starts without it.
      const next: GenerationState = { form: g.form, open: action.open, run: g.run };
      if (!action.open) return next;
      next.form = { ...g.form, scope: action.remaining !== undefined || (action.selectedCount ?? 0) > 0 ? 'selected' : 'collection' };
      if (action.remaining !== undefined) next.remaining = action.remaining;
      return next;
    }
    case 'generation-form-changed': {
      const form = { ...g.form, ...action.patch };
      return { ...g, form: { ...form, maxOperations: clamp(form.maxOperations, MAX_OPERATIONS_PER_GENERATION), maxCases: clamp(form.maxCases, MAX_CASES_PER_GENERATION) } };
    }
    case 'generation-started':
      return { ...g, run: { kind: 'loading', token: action.token, operations: action.operations } };
    case 'generation-succeeded':
      return g.run.kind !== 'loading' || g.run.token !== action.token ? g : { ...g, open: false, run: { kind: 'ok', response: action.response } };
    case 'generation-failed':
      return g.run.kind !== 'loading' || g.run.token !== action.token ? g : { ...g, run: { kind: 'error', error: action.error } };
    default:
      return g;
  }
}

export interface BulkRequestContext {
  collectionId: string;
  environmentId: string;
  selectedOperationIds: readonly string[];
  /** The collection the operation selection was made in. */
  selectionCollectionId: string | undefined;
}

/** Undefined when the form does not describe a valid request; a selection from another collection is never used. */
export function toBulkRequest(state: SuiteState, ctx: BulkRequestContext): BulkGenerateTestsRequest | undefined {
  const { form, remaining } = state.generation;
  if (form.categories.length === 0) return undefined;
  let scope: BulkGenerateTestsRequest['scope'];
  if (form.scope === 'selected') {
    const ids = remaining ?? (ctx.selectionCollectionId === ctx.collectionId ? [...ctx.selectedOperationIds] : []);
    if (ids.length === 0) return undefined;
    scope = { kind: 'operations', operationIds: ids };
  } else if (form.scope === 'tag') {
    if (form.tag.trim() === '') return undefined;
    scope = { kind: 'tag', tag: form.tag };
  } else scope = { kind: 'collection' };
  return {
    collectionId: ctx.collectionId,
    environmentId: ctx.environmentId,
    scope,
    categories: form.categories,
    limits: { maxOperations: form.maxOperations, maxCases: form.maxCases },
    mergeMode: form.mergeMode,
  };
}

/** How many operations the form's scope covers, for the pre-estimate and the progress line. */
export function scopeOperationCount(form: GenerationForm, collection: ApiCollection | undefined, selectedCount: number, remaining?: readonly string[]): number {
  if (form.scope === 'selected') return remaining?.length ?? selectedCount;
  if (form.scope === 'tag') return collection?.operations.filter((o) => o.tags.includes(form.tag)).length ?? 0;
  return collection?.operations.length ?? 0;
}

export function suiteReducer(state: SuiteState, action: SuiteAction): SuiteState {
  switch (action.type) {
    case 'cases-load-started':
      return { ...state, list: { kind: 'loading', token: action.token } };
    case 'cases-loaded': {
      if (state.list.kind !== 'loading' || state.list.token !== action.token) return state;
      const { kept, pruned } = pruneIds(state.selectedCaseIds, new Set(action.response.testCases.map((c) => c.id)));
      return { ...state, list: { kind: 'ok', response: action.response }, selectedCaseIds: kept, prunedCases: pruned };
    }
    case 'cases-load-failed':
      return state.list.kind !== 'loading' || state.list.token !== action.token ? state : { ...state, list: { kind: 'error', error: action.error } };
    case 'eligibility-started':
      return { ...state, eligibility: { kind: 'loading', token: action.token } };
    case 'eligibility-loaded':
      return state.eligibility.kind !== 'loading' || state.eligibility.token !== action.token ? state : { ...state, eligibility: { kind: 'ok', response: action.response } };
    case 'eligibility-failed':
      return state.eligibility.kind !== 'loading' || state.eligibility.token !== action.token ? state : { ...state, eligibility: { kind: 'error', error: action.error } };
    case 'case-filter-changed':
      return { ...state, filters: { ...state.filters, ...action.patch } };
    case 'cases-toggled': {
      const valid = new Set(allCaseIds(state));
      const ids = action.ids.filter((id) => valid.has(id));
      return { ...state, prunedCases: 0, selectedCaseIds: action.selected ? selectIds(state.selectedCaseIds, ids) : deselectIds(state.selectedCaseIds, ids) };
    }
    case 'case-selection-cleared':
      return { ...state, selectedCaseIds: [], prunedCases: 0 };
    case 'operation-group-collapsed':
      return {
        ...state,
        collapsedOperations: state.collapsedOperations.includes(action.operationId)
          ? state.collapsedOperations.filter((id) => id !== action.operationId)
          : [...state.collapsedOperations, action.operationId],
      };
    case 'suite-notice': {
      const next = { ...state };
      if (action.notice === undefined) delete next.notice;
      else next.notice = action.notice;
      return next;
    }
    case 'case-form-opened':
      return { ...state, caseForm: action.form };
    case 'case-form-closed': {
      const next = { ...state };
      delete next.caseForm;
      return next;
    }
    case 'case-form-changed':
      return state.caseForm === undefined || state.caseForm.mode === 'view' ? state : { ...state, caseForm: { ...state.caseForm, values: { ...state.caseForm.values, ...action.patch } } };
    case 'case-form-validated': {
      if (state.caseForm === undefined) return state;
      const blocking = action.issues.filter((i) => i.severity === 'error' || i.severity === 'unsafe');
      return { ...state, caseForm: { ...state.caseForm, issues: action.issues, fieldErrors: { ...fieldErrorsFrom(blocking), ...action.fieldErrors } } };
    }
    case 'case-form-save-started': {
      if (state.caseForm === undefined) return state;
      const caseForm = { ...state.caseForm, saving: true, fieldErrors: {} };
      delete caseForm.error;
      return { ...state, caseForm };
    }
    case 'case-form-save-failed':
      return state.caseForm === undefined ? state : { ...state, caseForm: { ...state.caseForm, saving: false, error: action.error, fieldErrors: fieldErrorsFrom(action.error.details ?? []) } };
    case 'generation-dialog-toggled':
    case 'generation-form-changed':
    case 'generation-started':
    case 'generation-succeeded':
    case 'generation-failed':
      return { ...state, generation: generationReducer(state.generation, action) };
    case 'preflight-started':
      return { ...state, preflight: { kind: 'loading', token: action.token, source: action.source } };
    case 'preflight-loaded':
      return state.preflight.kind !== 'loading' || state.preflight.token !== action.token
        ? state
        : { ...state, preflight: { kind: 'ready', token: action.token, source: state.preflight.source, response: action.response, confirmed: [], nextBatch: 0 } };
    case 'preflight-failed':
      return state.preflight.kind !== 'loading' || state.preflight.token !== action.token ? state : { ...state, preflight: { kind: 'error', error: action.error } };
    case 'state-change-confirmed': {
      const p = state.preflight;
      if (p.kind !== 'ready') return state;
      const rest = p.confirmed.filter((k) => k !== action.refKey);
      return { ...state, preflight: { ...p, confirmed: action.confirmed ? [...rest, action.refKey] : rest } };
    }
    case 'state-change-confirm-all': {
      const p = state.preflight;
      if (p.kind !== 'ready') return state;
      return { ...state, preflight: { ...p, confirmed: action.confirmed ? p.response.confirmationRequired.map(refKey) : [] } };
    }
    case 'preflight-closed':
      return { ...state, preflight: { kind: 'idle' } };
    case 'batch-advanced':
      return state.preflight.kind !== 'ready' || state.preflight.token !== action.token ? state : { ...state, preflight: { ...state.preflight, nextBatch: state.preflight.nextBatch + 1 } };
  }
}

const storedCases = (state: SuiteState): StoredTestCase[] => (state.list.kind === 'ok' ? state.list.response.testCases : []);

export function caseOrigin(c: StoredTestCase): CaseOriginView {
  if (c.origin === 'manual') return 'manual';
  return c.modified ? 'modified' : 'generated';
}

/** Read from the preflight by ref id and revision: a case edited since the preflight is `unknown` until the reload. */
export function caseEligibility(state: SuiteState, id: string): EligibilityView {
  const stored = storedCases(state).find((c) => c.id === id);
  if (stored === undefined || state.eligibility.kind !== 'ok') return 'unknown';
  const e = state.eligibility.response.cases.find((x) => x.ref.id === id && x.ref.revision === stored.revision);
  if (e === undefined) return 'unknown';
  const bucket = e.buckets[0];
  if (bucket !== undefined) return bucket;
  if (e.needsConfirmation) return 'needs-confirmation';
  return e.executable ? 'executable' : 'unknown';
}

export function filteredCases(state: SuiteState, collection?: ApiCollection): StoredTestCase[] {
  const f = state.filters;
  const needle = f.text.trim().toLowerCase();
  const methodOf = (c: StoredTestCase): HttpMethod | undefined => collection?.operations.find((o) => o.id === c.operationId)?.method;
  return storedCases(state).filter(
    (c) =>
      (needle === '' || [c.name, c.id, c.operationId, c.description].some((s) => s.toLowerCase().includes(needle))) &&
      (f.operationId === '' || c.operationId === f.operationId) &&
      (f.methods.length === 0 || ((m) => m !== undefined && f.methods.includes(m))(methodOf(c))) &&
      (f.categories.length === 0 || f.categories.includes(c.category)) &&
      (f.origins.length === 0 || f.origins.includes(caseOrigin(c))) &&
      (f.reviewStatuses.length === 0 || f.reviewStatuses.includes(c.reviewStatus)) &&
      (f.eligibility.length === 0 || f.eligibility.includes(caseEligibility(state, c.id))),
  );
}

export function isFilterActive(filters: CaseFilters): boolean {
  return (
    filters.text.trim() !== '' ||
    filters.operationId !== '' ||
    filters.methods.length + filters.categories.length + filters.origins.length + filters.reviewStatuses.length + filters.eligibility.length > 0
  );
}

/** Collection order; operations the collection no longer has come last. */
export function groupByOperation(cases: readonly StoredTestCase[], collection: ApiCollection | undefined): { operation: ApiOperation | undefined; cases: StoredTestCase[] }[] {
  const known = (collection?.operations ?? []).map((operation) => ({ operation: operation as ApiOperation | undefined, cases: cases.filter((c) => c.operationId === operation.id) })).filter((g) => g.cases.length > 0);
  const knownIds = new Set((collection?.operations ?? []).map((o) => o.id));
  const orphans = cases.filter((c) => !knownIds.has(c.operationId));
  const orphanGroups = [...new Set(orphans.map((c) => c.operationId))].map((id) => ({ operation: undefined as ApiOperation | undefined, cases: orphans.filter((c) => c.operationId === id) }));
  return [...known, ...orphanGroups];
}

/** The whole stored list, never only the filtered or rendered rows. */
export const allCaseIds = (state: SuiteState): string[] => storedCases(state).map((c) => c.id);

export function eligibleCaseIds(state: SuiteState): string[] {
  return allCaseIds(state).filter((id) => {
    const e = caseEligibility(state, id);
    return e === 'executable' || e === 'needs-confirmation';
  });
}

export interface SelectionSummary {
  total: number;
  selected: number;
  executable: number;
  reviewRequired: number;
  authBlocked: number;
  policyBlocked: number;
  unresolvedPrecondition: number;
  invalid: number;
  stale: number;
  unknown: number;
  scope: 'selection' | 'whole collection';
}

/** Counts come from the preflight buckets; a case in several buckets counts in each, as the preflight does. */
export function selectionSummary(state: SuiteState): SelectionSummary {
  const stored = storedCases(state);
  const whole = state.selectedCaseIds.length === 0;
  const ids = whole ? stored.map((c) => c.id) : state.selectedCaseIds;
  const inBucket = (b: EligibilityBucket): number =>
    state.eligibility.kind !== 'ok'
      ? 0
      : ids.filter((id) => {
          const rev = stored.find((c) => c.id === id)?.revision;
          return state.eligibility.kind === 'ok' && state.eligibility.response.cases.some((e) => e.ref.id === id && e.ref.revision === rev && e.buckets.includes(b));
        }).length;
  return {
    total: state.list.kind === 'ok' ? state.list.response.total : 0,
    selected: state.selectedCaseIds.length,
    executable: ids.filter((id) => caseEligibility(state, id) === 'executable' || caseEligibility(state, id) === 'needs-confirmation').length,
    reviewRequired: inBucket('review-required'),
    authBlocked: inBucket('auth-blocked'),
    policyBlocked: inBucket('policy-blocked'),
    unresolvedPrecondition: inBucket('unresolved-precondition'),
    invalid: inBucket('invalid'),
    stale: inBucket('stale'),
    unknown: ids.filter((id) => caseEligibility(state, id) === 'unknown').length,
    scope: whole ? 'whole collection' : 'selection',
  };
}

export function toRefs(state: SuiteState, ids: readonly string[]): TestCaseRef[] {
  return storedCases(state).filter((c) => ids.includes(c.id)).map((c) => ({ id: c.id, revision: c.revision }));
}

export function expectedStatus(c: StoredTestCase): number | undefined {
  const status = c.assertions.find((a) => a.type === 'status');
  return status?.type === 'status' ? status.expected : undefined;
}

/** The refs of the batch the next click runs. Unconfirmed state-changing refs are still sent: the server reports them blocked. */
export function currentBatch(state: SuiteState): TestCaseRef[] {
  const p = state.preflight;
  if (p.kind !== 'ready') return [];
  if (p.response.batchPlan.required) return p.response.batchPlan.batches[p.nextBatch] ?? [];
  // An unbatched plan is one run: after it was accepted the confirmations are spent.
  return p.nextBatch >= 1 ? [] : p.response.eligibleRefs;
}

export function toRunBatch(state: SuiteState): RunStoredTestsRequest | undefined {
  const p = state.preflight;
  const refs = currentBatch(state);
  if (p.kind !== 'ready' || refs.length === 0) return undefined;
  const needing = new Set(p.response.confirmationRequired.map(refKey));
  const confirmed = new Set(p.confirmed);
  return {
    collectionId: p.response.collectionId,
    environmentId: p.response.environment.id,
    refs,
    confirmedStateChanges: refs.filter((r) => needing.has(refKey(r)) && confirmed.has(refKey(r))),
  };
}
