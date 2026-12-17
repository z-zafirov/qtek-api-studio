import type { ApiCollection, ApiOperation, HttpMethod, OperationAuthCheck, ReviewStatus, StoredTestCase, TestCategory } from '@studio/contracts';
import { Fragment } from 'react';
import { triState } from '../state/selection.js';
import { caseOrigin, expectedStatus, isFilterActive, type CaseFilters, type CaseOriginView, type EligibilityView, type SelectionSummary as Summary } from '../state/suite-state.js';
import { CATEGORY_LABEL } from '../state/studio-state.js';
import { OperationAuthBadges } from './OperationAuthBadges.js';
import { StatusBadge, type BadgeTone } from './ui/StatusBadge.js';
import { MethodBadge } from './ui/MethodBadge.js';
import { TriStateCheckbox } from './ui/TriStateCheckbox.js';

export interface TestCaseTableProps {
  /** Filtered cases grouped by operation. */
  groups: { operation: ApiOperation | undefined; cases: StoredTestCase[] }[];
  /** Every stored case, for the per-category menu. */
  allCases: readonly StoredTestCase[];
  collection: ApiCollection | undefined;
  selectedIds: readonly string[];
  summary: Summary;
  filters: CaseFilters;
  /** The whole stored list, never only the rendered rows. */
  allIds: readonly string[];
  eligibleIds: readonly string[];
  collapsed: readonly string[];
  eligibilityOf: (id: string) => EligibilityView;
  /** First backend reason a case is blocked, shown in `title`. */
  reasonOf: (id: string) => string | undefined;
  authOf: (operationId: string) => OperationAuthCheck | undefined;
  onToggle: (ids: string[], selected: boolean) => void;
  onSelectAll: () => void;
  onSelectEligible: () => void;
  onSelectFiltered: () => void;
  onDeselectAll: () => void;
  onSelectCategory: (ids: string[]) => void;
  onFilterChange: (patch: Partial<CaseFilters>) => void;
  onView: (id: string) => void;
  onEdit: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onCollapse: (operationId: string) => void;
}

const COLUMNS = ['Name', 'Method', 'Path', 'Category', 'Origin', 'Review', 'Auth', 'Eligibility', 'Expected', 'Assertions', 'Actions'];
const METHODS: HttpMethod[] = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'];
const CATEGORIES: TestCategory[] = ['positive', 'negative', 'boundary', 'pairwise'];
const ORIGINS: CaseOriginView[] = ['manual', 'generated', 'modified'];
const REVIEW_LABEL: Record<ReviewStatus, string> = { 'review-required': 'Review required', approved: 'Approved', 'not-required': 'No review needed' };
const ELIGIBILITY: EligibilityView[] = ['executable', 'needs-confirmation', 'review-required', 'auth-blocked', 'policy-blocked', 'unresolved-precondition', 'invalid', 'stale', 'unknown'];
const ELIGIBILITY_LABEL: Record<EligibilityView, string> = {
  executable: 'Executable',
  'needs-confirmation': 'Needs confirmation',
  'review-required': 'Review required',
  'auth-blocked': 'Auth-blocked',
  'policy-blocked': 'Policy-blocked',
  'unresolved-precondition': 'Unresolved prerequisites',
  invalid: 'Invalid',
  stale: 'Stale',
  unknown: 'Unknown',
};
const ELIGIBILITY_TONE: Record<EligibilityView, BadgeTone> = {
  executable: 'pass',
  'needs-confirmation': 'warn',
  'review-required': 'warn',
  'auth-blocked': 'blocked',
  'policy-blocked': 'blocked',
  'unresolved-precondition': 'draft',
  invalid: 'fail',
  stale: 'skip',
  unknown: 'neutral',
};
const INTENT_LABEL = { configured: 'Configured', none: 'No credentials', 'synthetic-invalid': 'Synthetic invalid' } as const;

const toggleIn = <T,>(list: readonly T[], value: T): T[] => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

function MultiSelect<T extends string>({ label, options, selected, labelOf, onChange }: { label: string; options: readonly T[]; selected: readonly T[]; labelOf: (v: T) => string; onChange: (next: T[]) => void }) {
  return (
    <details className="menu">
      <summary>{selected.length === 0 ? label : `${label} (${selected.length})`}</summary>
      <div className="menu-items">
        {options.map((o) => (
          <label key={o} className="check">
            <input type="checkbox" checked={selected.includes(o)} onChange={() => onChange(toggleIn(selected, o))} />
            {labelOf(o)}
          </label>
        ))}
      </div>
    </details>
  );
}

function FiltersBar({ props }: { props: TestCaseTableProps }) {
  const { filters, collection, onFilterChange } = props;
  return (
    <div className="filters-bar" role="search" aria-label="Test case filters">
      <input type="search" aria-label="Search test cases" placeholder="Search test cases" value={filters.text} onChange={(e) => onFilterChange({ text: e.target.value })} />
      <select aria-label="Operation filter" value={filters.operationId} onChange={(e) => onFilterChange({ operationId: e.target.value })}>
        <option value="">All operations</option>
        {(collection?.operations ?? []).map((o) => (
          <option key={o.id} value={o.id}>{`${o.method} ${o.path}`}</option>
        ))}
      </select>
      <span className="chips" role="group" aria-label="Method filter">
        {METHODS.map((m) => (
          <button key={m} type="button" className="chip" aria-pressed={filters.methods.includes(m)} onClick={() => onFilterChange({ methods: toggleIn(filters.methods, m) })}>
            {m}
          </button>
        ))}
      </span>
      <MultiSelect label="Category" options={CATEGORIES} selected={filters.categories} labelOf={(c) => CATEGORY_LABEL[c]} onChange={(categories) => onFilterChange({ categories })} />
      <MultiSelect label="Origin" options={ORIGINS} selected={filters.origins} labelOf={(o) => o[0]?.toUpperCase() + o.slice(1)} onChange={(origins) => onFilterChange({ origins })} />
      <MultiSelect label="Review status" options={['review-required', 'approved', 'not-required'] as ReviewStatus[]} selected={filters.reviewStatuses} labelOf={(r) => REVIEW_LABEL[r]} onChange={(reviewStatuses) => onFilterChange({ reviewStatuses })} />
      <MultiSelect label="Eligibility" options={ELIGIBILITY} selected={filters.eligibility} labelOf={(e) => ELIGIBILITY_LABEL[e]} onChange={(eligibility) => onFilterChange({ eligibility })} />
    </div>
  );
}

function CaseRow({ c, op, props }: { c: StoredTestCase; op: ApiOperation | undefined; props: TestCaseTableProps }) {
  const eligibility = props.eligibilityOf(c.id);
  const draft = c.validation.draft;
  const reason = props.reasonOf(c.id);
  const origin = c.generation?.kind === 'ai-proposal' ? 'AI proposal' : { manual: 'Manual', generated: 'Generated', modified: 'Modified' }[caseOrigin(c)];
  const status = expectedStatus(c);
  const label = draft && eligibility === 'unresolved-precondition' ? 'Draft · unresolved prerequisites' : ELIGIBILITY_LABEL[eligibility];
  return (
    <tr>
      <td>
        <input type="checkbox" aria-label={`Select ${c.name}`} checked={props.selectedIds.includes(c.id)} onChange={(e) => props.onToggle([c.id], e.target.checked)} />
      </td>
      <td>
        <strong>{c.name}</strong>
      </td>
      <td>{op === undefined ? '—' : <MethodBadge method={op.method} />}</td>
      <td>{op === undefined ? c.operationId : <code>{op.path}</code>}</td>
      <td>{CATEGORY_LABEL[c.category]}</td>
      <td>
        <StatusBadge tone={c.origin === 'manual' ? 'neutral' : 'security'}>{origin}</StatusBadge>
      </td>
      <td>
        <StatusBadge tone={c.reviewStatus === 'review-required' ? 'warn' : c.reviewStatus === 'approved' ? 'pass' : 'neutral'}>
          {c.reviewStatus === 'approved' ? `Approved (rev ${c.approvedRevision ?? c.revision})` : REVIEW_LABEL[c.reviewStatus]}
        </StatusBadge>
      </td>
      <td>
        <span>{INTENT_LABEL[c.authIntent]}</span>
        {c.authIntent === 'configured' && c.request.credentialRef !== undefined && <code>{` · ${c.request.credentialRef}`}</code>}
        {op !== undefined && <OperationAuthBadges operation={op} compact {...(props.authOf(op.id) === undefined ? {} : { check: props.authOf(op.id) as OperationAuthCheck })} />}
      </td>
      <td {...(reason === undefined ? {} : { title: reason })}>
        <StatusBadge tone={draft ? 'draft' : ELIGIBILITY_TONE[eligibility]}>{label}</StatusBadge>
      </td>
      <td>{status === undefined ? '—' : status}</td>
      <td>{c.assertions.length === 0 ? '0 · review required' : c.assertions.length}</td>
      <td className="row-actions">
        <button type="button" onClick={() => props.onView(c.id)}>View</button>
        <button type="button" onClick={() => props.onEdit(c.id)}>Edit</button>
        <button type="button" onClick={() => props.onDuplicate(c.id)}>Duplicate</button>
        <button type="button" onClick={() => props.onDelete(c.id)}>Delete</button>
      </td>
    </tr>
  );
}

export function TestCaseTable(props: TestCaseTableProps) {
  const selected = new Set(props.selectedIds);
  const filterActive = isFilterActive(props.filters);
  const filteredIds = props.groups.flatMap((g) => g.cases.map((c) => c.id));
  const categoryIds = (category: TestCategory): string[] => props.allCases.filter((c) => c.category === category).map((c) => c.id);
  return (
    <div className="test-case-table">
      <FiltersBar props={props} />
      <div className="selection-toolbar">
        <TriStateCheckbox
          state={triState(selected, props.allIds)}
          label={`Select all ${props.allIds.length} test cases in this collection`}
          onChange={(next) => (next === 'all' ? props.onSelectAll() : props.onDeselectAll())}
          disabled={props.allIds.length === 0}
        />
        <button type="button" onClick={props.onSelectAll} disabled={props.allIds.length === 0}>{`Select All (${props.allIds.length})`}</button>
        <button type="button" onClick={props.onSelectEligible} disabled={props.eligibleIds.length === 0}>{`Select Eligible (${props.eligibleIds.length})`}</button>
        {filterActive && (
          <>
            <button type="button" onClick={props.onSelectFiltered} disabled={filteredIds.length === 0}>{`Select Filtered (${filteredIds.length})`}</button>
            <span className="muted">{`selects only the ${filteredIds.length} cases matching the current filter`}</span>
          </>
        )}
        <button type="button" onClick={props.onDeselectAll} disabled={props.selectedIds.length === 0}>Deselect All</button>
        <details className="menu">
          <summary>Select category ▾</summary>
          <div className="menu-items">
            {CATEGORIES.map((c) => (
              <button key={c} type="button" onClick={() => props.onSelectCategory(categoryIds(c))}>{CATEGORY_LABEL[c]}</button>
            ))}
            <button type="button" onClick={() => props.onSelectCategory(props.allCases.filter((c) => c.origin === 'manual').map((c) => c.id))}>Manual-only</button>
          </div>
        </details>
      </div>
      {props.groups.length === 0 ? (
        <p className="muted">{props.allIds.length === 0 ? 'No stored test cases yet. Generate or add one.' : 'No test cases match the filter.'}</p>
      ) : (
        <table className="test-table">
          <thead>
            <tr>
              <th aria-label="Select" />
              {COLUMNS.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          {props.groups.map((g) => {
            const id = g.operation?.id ?? g.cases[0]?.operationId ?? '';
            const ids = g.cases.map((c) => c.id);
            const open = !props.collapsed.includes(id);
            const title = g.operation === undefined ? id : `${g.operation.method} ${g.operation.path}`;
            return (
              <tbody key={id}>
                <tr className="group-row">
                  <td>
                    <TriStateCheckbox state={triState(selected, ids)} label={`Select all cases of ${title}`} onChange={(next) => props.onToggle(ids, next === 'all')} />
                  </td>
                  <td colSpan={COLUMNS.length}>
                    <button type="button" aria-expanded={open} onClick={() => props.onCollapse(id)}>{open ? '▾' : '▸'}</button>{' '}
                    {g.operation === undefined ? <span className="muted">{`${id} (operation no longer in the collection)`}</span> : <><MethodBadge method={g.operation.method} /> <code>{g.operation.path}</code></>}
                    {` · ${g.cases.length} ${g.cases.length === 1 ? 'case' : 'cases'} `}
                    {g.operation !== undefined && <OperationAuthBadges operation={g.operation} compact {...(props.authOf(g.operation.id) === undefined ? {} : { check: props.authOf(g.operation.id) as OperationAuthCheck })} />}
                  </td>
                </tr>
                {open && g.cases.map((c) => <Fragment key={c.id}><CaseRow c={c} op={g.operation} props={props} /></Fragment>)}
              </tbody>
            );
          })}
        </table>
      )}
    </div>
  );
}
