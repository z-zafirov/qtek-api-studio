import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { StoredTestCase } from '@studio/contracts';
import { allCaseIds, filteredCases, groupByOperation, initialSuiteState, selectionSummary, suiteReducer, type SuiteState } from '../state/suite-state.js';
import { caseEligibility, caseListResponse, fixtureCollection, getStation, listSessions, preflightResponse, storedCase } from './fixtures.js';
import { SelectionSummary } from './SelectionSummary.js';
import { TestCaseTable, type TestCaseTableProps } from './TestCaseTable.js';

const manual = storedCase({ id: 'tcr_000000000000000a', name: 'Manual one', origin: 'manual', generation: null, authIntent: 'configured', reviewStatus: 'approved', approvedRevision: 1, assertions: [{ type: 'status', expected: 404 }] });
const generated = storedCase({ id: 'tcr_000000000000000b', name: 'Generated one', reviewStatus: 'review-required', requiresReview: true, assertions: [] });
const modified = storedCase({ id: 'tcr_000000000000000c', name: 'Modified one', category: 'boundary', modified: true, operationId: 'listSessions' });
const blocked = storedCase({ id: 'tcr_000000000000000d', name: 'Blocked one', operationId: 'listSessions', validation: { valid: true, draft: true, issues: [] } });
const post = storedCase({ id: 'tcr_000000000000000e', name: 'Post one', operationId: 'postStation' });
const cases = [manual, generated, modified, blocked];

const postStation = { ...getStation, id: 'postStation', method: 'POST' as const };
const collection = { ...fixtureCollection, operations: [getStation, listSessions, postStation] };

function suiteWith(list: StoredTestCase[], selected: string[] = []): SuiteState {
  const loaded = suiteReducer(suiteReducer(initialSuiteState, { type: 'cases-load-started', token: 1 }), { type: 'cases-loaded', token: 1, response: caseListResponse(list) });
  const eligible = suiteReducer(
    suiteReducer(loaded, { type: 'eligibility-started', token: 2 }),
    {
      type: 'eligibility-loaded',
      token: 2,
      response: preflightResponse(
        list.map((c) =>
          c.id === blocked.id
            ? caseEligibility(c, { executable: false, buckets: ['unresolved-precondition'], reasons: [{ reason: 'prerequisite-unresolved', message: 'Seed a station first' }] })
            : c.id === generated.id
              ? caseEligibility(c, { executable: false, buckets: ['review-required'], reasons: [{ reason: 'not-approved', message: 'Needs approval' }] })
              : caseEligibility(c),
        ),
      ),
    },
  );
  return suiteReducer(eligible, { type: 'cases-toggled', ids: selected, selected: true });
}

function render(over: Partial<TestCaseTableProps> & { suite?: SuiteState } = {}): string {
  const suite = over.suite ?? suiteWith(cases);
  const rest = Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'suite'));
  const filtered = filteredCases(suite, collection);
  const props: TestCaseTableProps = {
    groups: groupByOperation(filtered, collection),
    allCases: filteredCases({ ...suite, filters: initialSuiteState.filters }),
    collection,
    selectedIds: suite.selectedCaseIds,
    summary: selectionSummary(suite),
    filters: suite.filters,
    eligibleIds: [manual.id, modified.id],
    allIds: allCaseIds(suite),
    eligibilityOf: (id) => (id === blocked.id ? 'unresolved-precondition' : id === generated.id ? 'review-required' : 'executable'),
    reasonOf: (id) => (id === blocked.id ? 'Seed a station first' : id === generated.id ? 'Needs approval' : undefined),
    authOf: () => undefined,
    collapsed: [],
    onToggle: () => undefined,
    onSelectAll: () => undefined,
    onSelectEligible: () => undefined,
    onSelectFiltered: () => undefined,
    onDeselectAll: () => undefined,
    onSelectCategory: () => undefined,
    onFilterChange: () => undefined,
    onView: () => undefined,
    onEdit: () => undefined,
    onDuplicate: () => undefined,
    onDelete: () => undefined,
    onCollapse: () => undefined,
    ...rest,
  };
  return renderToStaticMarkup(<TestCaseTable {...props} />);
}

describe('TestCaseTable', () => {
  it('every column rendered for manual, generated, modified rows', () => {
    const html = render();
    for (const h of ['Name', 'Method', 'Path', 'Category', 'Origin', 'Review', 'Auth', 'Eligibility', 'Expected', 'Assertions', 'Actions']) expect(html).toContain(`>${h}<`);
    expect(html).toContain('>Manual<');
    expect(html).toContain('>Generated<');
    expect(html).toContain('>Modified<');
    expect(html).toContain('Approved (rev 1)');
    expect(html).toContain('>Review required<');
    expect(html).toContain('No review needed');
    expect(html).toContain('Configured');
    expect(html).toContain('No credentials');
    expect(html).toContain('>404<');
    for (const action of ['View', 'Edit', 'Duplicate', 'Delete']) expect(html).toContain(`>${action}<`);
  });
  it('labels an AI proposal origin', () => {
    const ai = storedCase({ id: 'tcr_00000000000000aa', generation: { kind: 'ai-proposal', generatedCaseId: 'ai_0123456789abcdef', environmentId: 'charge-fallback', categories: [], generatedAt: '2026-12-16T00:00:00.000Z' } });
    expect(render({ suite: suiteWith([ai]) })).toContain('>AI proposal<');
  });
  it('header checkbox mixed for partial selection', () => {
    const html = render({ suite: suiteWith(cases, [manual.id]) });
    expect(html).toMatch(/aria-label="Select all 4 test cases in this collection"[^>]*data-state="some"/);
    expect(render({ suite: suiteWith(cases, cases.map((c) => c.id)) })).toMatch(/aria-label="Select all 4 test cases in this collection"[^>]*data-state="all"/);
  });
  it('group checkbox selects that operation\'s cases', () => {
    const picked: string[][] = [];
    const html = render({ onToggle: (ids) => picked.push(ids) });
    expect(html).toContain('aria-label="Select all cases of GET /fallback/v1/stations/{stationId}"');
    expect(html).toMatch(/aria-label="Select all cases of GET \/fallback\/v1\/sessions"[^>]*data-state="none"/);
  });
  it('Select Filtered only when a filter is active and labelled separately', () => {
    expect(render()).not.toContain('Select Filtered');
    const suite = suiteReducer(suiteWith(cases), { type: 'case-filter-changed', patch: { categories: ['boundary'] } });
    const html = render({ suite });
    expect(html).toContain('Select Filtered (1)');
    expect(html).toContain('selects only the 1 cases matching the current filter');
    expect(html).toContain('Select All (4)');
    expect(html).toContain('Select Eligible (2)');
    expect(html).toContain('>Deselect All<');
  });
  it('zero-assertion row shows review required', () => {
    expect(render()).toContain('0 · review required');
  });
  it('blocked row shows reason in title', () => {
    const html = render();
    expect(html).toContain('title="Seed a station first"');
    expect(html).toContain('Draft · unresolved prerequisites');
    expect(html).toContain('title="Needs approval"');
  });
  it('rows grouped by operation; POST and GET on the same path are separate groups', () => {
    const html = render({ suite: suiteWith([...cases, post]) });
    expect(html.match(/aria-label="Select all cases of /g)).toHaveLength(3);
    expect(html).toContain('aria-label="Select all cases of POST /fallback/v1/stations/{stationId}"');
  });
  it('shows an empty state without cases', () => {
    expect(render({ suite: suiteWith([]), groups: [], allIds: [] })).toContain('No stored test cases');
  });
});

describe('SelectionSummary', () => {
  it('shows counts, the scope label and the storage note', () => {
    const suite = suiteWith(cases, [manual.id, blocked.id]);
    const html = renderToStaticMarkup(<SelectionSummary summary={selectionSummary(suite)} storage="in-memory" />);
    expect(html).toContain('Total 4');
    expect(html).toContain('Selected 2');
    expect(html).toContain('Unresolved prerequisites 1');
    expect(html).toContain('Storage: in memory (lost on restart)');
    expect(renderToStaticMarkup(<SelectionSummary summary={selectionSummary(suiteWith(cases))} storage="in-memory" />)).toContain('whole collection');
  });
});
