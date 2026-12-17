import type { ApiCollection, OperationAuthCheck } from '@studio/contracts';
import type { ReactNode } from 'react';
import {
  allCaseIds,
  caseEligibility,
  eligibleCaseIds,
  emptyFilters,
  filteredCases,
  groupByOperation,
  selectionSummary,
  type SuiteAction,
  type SuiteState,
} from '../state/suite-state.js';
import { SelectionSummary } from './SelectionSummary.js';
import { TestCaseTable } from './TestCaseTable.js';
import { Card } from './ui/Card.js';

export interface TestDesignPanelProps {
  collection?: ApiCollection;
  suite: SuiteState;
  authOf: (operationId: string) => OperationAuthCheck | undefined;
  dispatch: (action: SuiteAction) => void;
  onSelectOperations: () => void;
  /** Generation, the case form and the runs arrive with their own tasks; a missing handler disables its button. */
  onGenerate?: () => void;
  onAdd?: () => void;
  onRunSelected?: () => void;
  onRunAllEligible?: () => void;
  onView?: (id: string) => void;
  onEdit?: (id: string) => void;
  onDuplicate?: (id: string) => void;
  onDelete?: (id: string) => void;
  /** The last generation summary, when there is one. */
  generationSlot?: ReactNode;
}

export function TestDesignPanel(props: TestDesignPanelProps) {
  const { collection, suite, dispatch } = props;
  if (collection === undefined) {
    return (
      <Card title="Test Design" icon="designer" className="test-design">
        <p className="notice">Only selected cases run, one at a time. Unreviewed cases are skipped.</p>
        <p>Open a collection to design tests.</p>
      </Card>
    );
  }
  const allIds = allCaseIds(suite);
  const eligibleIds = eligibleCaseIds(suite);
  const filtered = filteredCases(suite, collection);
  const select = (ids: string[]): void => dispatch({ type: 'cases-toggled', ids, selected: true });
  const eligibleSelected = suite.selectedCaseIds.filter((id) => eligibleIds.includes(id));
  const reason = (id: string): string | undefined =>
    suite.eligibility.kind === 'ok' ? suite.eligibility.response.cases.find((e) => e.ref.id === id)?.reasons[0]?.message : undefined;
  return (
    <Card title="Test Design" icon="designer" className="test-design">
      <p className="notice">Only selected cases run, one at a time. Unreviewed cases are skipped.</p>
      <div className="design-toolbar">
        <button type="button" className="secondary" onClick={props.onSelectOperations}>Select API Operations</button>
        <button type="button" disabled={props.onGenerate === undefined} onClick={props.onGenerate}>Generate Test Cases</button>
        <button type="button" className="secondary" disabled={props.onAdd === undefined} onClick={props.onAdd}>Add Test Case</button>
        <button type="button" disabled={props.onRunSelected === undefined || eligibleSelected.length === 0} onClick={props.onRunSelected}>
          {`Run Selected (${eligibleSelected.length})`}
        </button>
        <button type="button" disabled={props.onRunAllEligible === undefined || eligibleIds.length === 0} onClick={props.onRunAllEligible}>
          {`Run All Eligible (${eligibleIds.length})`}
        </button>
      </div>
      {suite.notice !== undefined && <p className="notice" role="status">{suite.notice}</p>}
      {suite.prunedCases > 0 && <p className="muted">{`Removed ${suite.prunedCases} selected ${suite.prunedCases === 1 ? 'case' : 'cases'} that no longer exist`}</p>}
      {suite.list.kind === 'loading' && <p className="spinner">Loading test cases…</p>}
      {suite.list.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{suite.list.error.code}</strong>: {suite.list.error.message}
        </div>
      )}
      {suite.eligibility.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{suite.eligibility.error.code}</strong>: {suite.eligibility.error.message}
        </div>
      )}
      <SelectionSummary summary={selectionSummary(suite)} storage={suite.list.kind === 'ok' ? suite.list.response.storage : undefined} />
      <TestCaseTable
        groups={groupByOperation(filtered, collection)}
        allCases={filteredCases({ ...suite, filters: emptyFilters })}
        collection={collection}
        selectedIds={suite.selectedCaseIds}
        summary={selectionSummary(suite)}
        filters={suite.filters}
        allIds={allIds}
        eligibleIds={eligibleIds}
        collapsed={suite.collapsedOperations}
        eligibilityOf={(id) => caseEligibility(suite, id)}
        reasonOf={reason}
        authOf={props.authOf}
        onToggle={(ids, selected) => dispatch({ type: 'cases-toggled', ids, selected })}
        onSelectAll={() => select(allIds)}
        onSelectEligible={() => select(eligibleIds)}
        onSelectFiltered={() => select(filtered.map((c) => c.id))}
        onDeselectAll={() => dispatch({ type: 'case-selection-cleared' })}
        onSelectCategory={select}
        onFilterChange={(patch) => dispatch({ type: 'case-filter-changed', patch })}
        onView={(id) => props.onView?.(id)}
        onEdit={(id) => props.onEdit?.(id)}
        onDuplicate={(id) => props.onDuplicate?.(id)}
        onDelete={(id) => props.onDelete?.(id)}
        onCollapse={(operationId) => dispatch({ type: 'operation-group-collapsed', operationId })}
      />
      {props.generationSlot}
    </Card>
  );
}
