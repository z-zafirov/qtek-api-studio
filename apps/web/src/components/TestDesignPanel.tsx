import type { ApiOperation, GenerateTestsResponse, TestCase, TestCategory } from '@studio/contracts';
import { ALL_TEST_CATEGORIES, assertionSummary, requestSummary, type StudioState } from '../state/studio-state.js';

export interface TestDesignPanelProps {
  operation?: ApiOperation;
  categories: readonly TestCategory[];
  canGenerate: boolean;
  design: StudioState['design'];
  /** AI proposals the user accepted: same select and review controls as the generated cases. */
  acceptedProposals?: TestCase[];
  onToggleCategory: (category: TestCategory) => void;
  onGenerate: () => void;
  selectedCaseIds: readonly string[];
  reviewedCaseIds: readonly string[];
  includeIntentionalFailure: boolean;
  canRun: boolean;
  running: boolean;
  canExport: boolean;
  exporting: boolean;
  onToggleCase: (id: string) => void;
  onMarkReviewed: (id: string) => void;
  onToggleIntentionalFailure: () => void;
  onRun: () => void;
  onExport: () => void;
}

type CaseControls = Pick<TestDesignPanelProps, 'selectedCaseIds' | 'reviewedCaseIds' | 'onToggleCase' | 'onMarkReviewed'>;

const MAX_WARNINGS_SHOWN = 20;

const DATA_LABELS: Record<GenerateTestsResponse['dataClass'], string> = {
  synthetic: 'FALLBACK (synthetic)',
  live: 'Live spec (Charge demo, not E2-verified)',
  'local-file': 'Local file',
};

function Pairwise({ report }: { report: NonNullable<GenerateTestsResponse['pairwise']> }) {
  const synthetic = report.source === 'synthetic-fixture';
  return (
    <section className="pairwise">
      <h3>Pairwise</h3>
      <p className={synthetic ? 'badge offline' : 'badge'}>{synthetic ? 'SYNTHETIC FIXTURE — FALLBACK, not a Charge schema' : 'Documented factors'}</p>
      <p>{report.label}</p>
      <p>
        Pair coverage {report.covered}/{report.required}
      </p>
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

function CaseTable({ operation, cases, accepted, controls }: { operation: ApiOperation; cases: TestCase[]; accepted: TestCase[]; controls: CaseControls }) {
  if (cases.length === 0 && accepted.length === 0) return null;
  const rows = [...cases.map((testCase) => ({ testCase, ai: false })), ...accepted.map((testCase) => ({ testCase, ai: true }))];
  return (
    <table className="test-table">
      <thead>
        <tr>
          <th>Run</th>
          <th>Id</th>
          <th>Category</th>
          <th>Request</th>
          <th>Assertions</th>
          <th>Review</th>
          <th>Rationale</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ testCase: c, ai }) => (
          <tr key={c.id}>
            <td>
              <input type="checkbox" aria-label={`Select ${c.id}`} checked={controls.selectedCaseIds.includes(c.id)} onChange={() => controls.onToggleCase(c.id)} />
            </td>
            <td>
              {c.id}
              {ai && <span className="badge offline">AI proposal</span>}
            </td>
            <td>{c.category}</td>
            <td>{requestSummary(operation, c.request)}</td>
            <td>{c.assertions.length === 0 ? 'none — review' : c.assertions.map(assertionSummary).join(', ')}</td>
            <td>
              {c.requiresReview &&
                (controls.reviewedCaseIds.includes(c.id) ? (
                  <span className="badge live">Reviewed</span>
                ) : (
                  <>
                    <span className="badge offline">Needs review</span>{' '}
                    <button type="button" onClick={() => controls.onMarkReviewed(c.id)}>
                      Mark reviewed
                    </button>
                  </>
                ))}
            </td>
            <td>{c.rationale}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Result({ operation, response, accepted, controls }: { operation: ApiOperation; response: GenerateTestsResponse; accepted: TestCase[]; controls: CaseControls }) {
  const shown = response.warnings.slice(0, MAX_WARNINGS_SHOWN);
  const hidden = response.warnings.length - shown.length;
  return (
    <>
      <p className="badge">Data: {DATA_LABELS[response.dataClass]}</p>
      <CaseTable operation={operation} cases={response.cases} accepted={accepted} controls={controls} />
      {response.warnings.length > 0 && (
        <ul className="warnings">
          {shown.map((w) => (
            <li key={`${w.code}:${w.path ?? ''}:${w.caseId ?? ''}:${w.message}`}>
              {w.code}: {w.message}
            </li>
          ))}
          {hidden > 0 && <li>…and {hidden} more</li>}
        </ul>
      )}
      {response.pairwise !== undefined && <Pairwise report={response.pairwise} />}
    </>
  );
}

export function TestDesignPanel(props: TestDesignPanelProps) {
  const { operation, design } = props;
  const accepted = props.acceptedProposals ?? [];
  return (
    <section className="panel test-design">
      <h2>Test Design</h2>
      <p className="notice">Only selected cases run, one at a time. Unreviewed cases are skipped.</p>
      {operation === undefined ? (
        <p>Select an operation to design tests.</p>
      ) : (
        <div className="row">
          {ALL_TEST_CATEGORIES.map((category) => (
            <label key={category}>
              <input type="checkbox" checked={props.categories.includes(category)} onChange={() => props.onToggleCategory(category)} /> {category}
            </label>
          ))}
        </div>
      )}
      <button type="button" disabled={operation === undefined || !props.canGenerate || design.kind === 'loading'} onClick={props.onGenerate}>
        Generate
      </button>
      {design.kind === 'loading' && <p className="spinner">Generating…</p>}
      {design.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{design.error.code}</strong>: {design.error.message}
        </div>
      )}
      {(design.kind === 'result' || accepted.length > 0) && operation !== undefined && (
        <>
          {design.kind === 'result' ? (
            <Result operation={operation} response={design.response} accepted={accepted} controls={props} />
          ) : (
            <CaseTable operation={operation} cases={[]} accepted={accepted} controls={props} />
          )}
          <div className="row">
            <label>
              <input type="checkbox" checked={props.includeIntentionalFailure} onChange={props.onToggleIntentionalFailure} /> Add CH-07 intentional failure (demo, not a Charge defect)
            </label>
            <button type="button" disabled={!props.canRun || props.running} onClick={props.onRun}>
              Run selected ({props.selectedCaseIds.length})
            </button>
            <button type="button" disabled={!props.canExport || props.exporting} onClick={props.onExport}>
              Export selected to Playwright
            </button>
          </div>
        </>
      )}
    </section>
  );
}
