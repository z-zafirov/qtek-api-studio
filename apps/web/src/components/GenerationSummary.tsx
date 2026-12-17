import { MAX_WARNINGS_PER_OPERATION_RESULT, type BulkGenerateTestsResponse, type OperationGenerationResult, type PairwiseReport, type TestCategory } from '@studio/contracts';
import { CATEGORY_LABEL } from '../state/studio-state.js';
import { GENERATION_CATEGORIES } from '../state/suite-state.js';
import { StatusBadge, type BadgeTone } from './ui/StatusBadge.js';

export interface GenerationSummaryProps {
  response: BulkGenerateTestsResponse;
  /** Non-skipped pairwise results of the last run, per operation id; an operation that was not run has no entry. */
  pairwiseExecuted?: Record<string, number>;
  onGenerateRemaining: (operationIds: string[]) => void;
}

export const DATA_LABELS: Record<BulkGenerateTestsResponse['dataClass'], string> = {
  synthetic: 'FALLBACK (synthetic)',
  live: 'Live spec (Charge demo, not E2-verified)',
  'local-file': 'Local file',
};

const STATUS: Record<OperationGenerationResult['status'], { label: string; tone: BadgeTone }> = {
  generated: { label: 'generated', tone: 'pass' },
  'no-applicable-cases': { label: 'no applicable cases', tone: 'neutral' },
  failed: { label: 'failed', tone: 'fail' },
  deferred: { label: 'deferred', tone: 'warn' },
};

function Pairwise({ report, generated, executed }: { report: PairwiseReport; generated: number; executed: number | undefined }) {
  const synthetic = report.source === 'synthetic-fixture';
  return (
    <section className="pairwise">
      <h4>Pairwise</h4>
      <p className={synthetic ? 'badge offline' : 'badge'}>{synthetic ? 'SYNTHETIC FIXTURE — FALLBACK, not a Charge schema' : 'Documented factors'}</p>
      <p>{report.label}</p>
      <dl className="pairwise-stats">
        <div>{`Factor source: ${synthetic ? 'demonstration (synthetic fixture)' : 'documented factors'}`}</div>
        <div>{`Designed combinations: ${report.rows.length}`}</div>
        <div>{`Pair coverage ${report.covered}/${report.required}`}</div>
        <div>{`Generated pairwise cases: ${generated}`}</div>
        <div>{`Executed: ${executed ?? 'not run yet'}`}</div>
      </dl>
      {report.missing.length > 0 && <p>Missing pairs: {report.missing.join(', ')}</p>}
      <table className="test-table">
        <thead>
          <tr>
            {report.factors.map((f) => (
              <th key={f.name}>{f.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row, index) => (
            <tr key={index}>
              {row.map((value, i) => (
                <td key={report.factors[i]?.name ?? i}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Warnings({ warnings }: { warnings: OperationGenerationResult['warnings'] }) {
  if (warnings.length === 0) return null;
  const shown = warnings.slice(0, MAX_WARNINGS_PER_OPERATION_RESULT);
  const hidden = warnings.length - shown.length;
  return (
    <ul className="warnings">
      {shown.map((w, i) => (
        <li key={`${i}:${w.code}:${w.path ?? ''}:${w.caseId ?? ''}`}>
          {w.code}: {w.message}
        </li>
      ))}
      {hidden > 0 && <li>{`+${hidden} more`}</li>}
    </ul>
  );
}

const Stat = ({ label, value }: { label: string; value: string | number }) => (
  <div>
    <dt>{label}</dt> <dd>{value}</dd>
  </div>
);

export function GenerationSummary({ response, pairwiseExecuted = {}, onGenerateRemaining }: GenerationSummaryProps) {
  const { summary } = response;
  const deferredReason = response.operations.find((o) => o.status === 'deferred' && o.reason !== undefined)?.reason;
  const remaining = response.remainingOperationIds;
  return (
    <section className="generation-summary" aria-label="Generation summary">
      <h3>Generation summary</h3>
      <p className="badge">Data: {DATA_LABELS[response.dataClass]}</p>
      {response.incomplete && (
        <div className="banner tone-warn" role="status">
          <p>{`Incomplete: ${remaining.length} operations were not processed${deferredReason === undefined ? '' : ` (${deferredReason})`}. Nothing else was claimed.`}</p>
          <button type="button" onClick={() => onGenerateRemaining(remaining)}>{`Generate remaining (${remaining.length})`}</button>
        </div>
      )}
      <dl className="generation-counts">
        <Stat label="Selected" value={summary.selected} />
        <Stat label="Processed" value={summary.processed} />
        <Stat label="With cases" value={summary.withCases} />
        <Stat label="Without applicable cases" value={summary.withoutApplicable} />
        <Stat label="Failed" value={summary.failed} />
        <Stat label="Deferred" value={summary.deferred} />
        <Stat label="Total cases" value={summary.totalCases} />
        <Stat label="Created" value={summary.created} />
        <Stat label="Duplicates" value={summary.duplicates} />
        <Stat label="Kept modified" value={summary.keptModified} />
        <Stat label="Review required" value={summary.reviewRequired} />
        <Stat label="Currently eligible" value={summary.currentlyEligible ?? 'n/a'} />
        <Stat label="Duration" value={`${Math.round(summary.durationMs * 10) / 10} ms`} />
      </dl>
      <ul className="generation-categories">
        {GENERATION_CATEGORIES.map((c: TestCategory) => (
          <li key={c}>{`${CATEGORY_LABEL[c]} ${summary.perCategory[c] ?? 0}`}</li>
        ))}
      </ul>
      <table className="test-table">
        <thead>
          <tr>
            <th>Method</th>
            <th>Path</th>
            <th>Status</th>
            <th>Generated</th>
            <th>Created</th>
            <th>Unchanged</th>
            <th>Duplicates</th>
            <th>Kept modified</th>
            <th>Review required</th>
            <th>Truncated</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          {response.operations.map((o) => (
            <tr key={o.operationId}>
              <td>{o.method}</td>
              <td>{o.path}</td>
              <td>
                <StatusBadge tone={STATUS[o.status].tone}>{STATUS[o.status].label}</StatusBadge>
                {o.reason !== undefined && <div className="muted">{o.reason}</div>}
              </td>
              <td>{o.generated}</td>
              <td>{o.created}</td>
              <td>{o.unchanged}</td>
              <td>{o.duplicates}</td>
              <td>{o.keptModified}</td>
              <td>{o.reviewRequired}</td>
              <td>{o.truncated ? 'yes' : 'no'}</td>
              <td>
                {o.error !== undefined && (
                  <div className="error">
                    <strong>{o.error.code}</strong>: {o.error.message}
                  </div>
                )}
                <Warnings warnings={o.warnings} />
                {o.pairwise !== undefined && <Pairwise report={o.pairwise} generated={o.perCategory.pairwise ?? 0} executed={pairwiseExecuted[o.operationId]} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
