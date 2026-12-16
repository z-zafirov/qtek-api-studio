import type { ApiOperation, GenerateTestsResponse, TestCategory } from '@studio/contracts';
import { ALL_TEST_CATEGORIES, assertionSummary, requestSummary, type StudioState } from '../state/studio-state.js';

export interface TestDesignPanelProps {
  operation?: ApiOperation;
  categories: readonly TestCategory[];
  canGenerate: boolean;
  design: StudioState['design'];
  onToggleCategory: (category: TestCategory) => void;
  onGenerate: () => void;
}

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

function Result({ operation, response }: { operation: ApiOperation; response: GenerateTestsResponse }) {
  const shown = response.warnings.slice(0, MAX_WARNINGS_SHOWN);
  const hidden = response.warnings.length - shown.length;
  return (
    <>
      <p className="badge">Data: {DATA_LABELS[response.dataClass]}</p>
      {response.cases.length > 0 && (
        <table className="test-table">
          <thead>
            <tr>
              <th>Id</th>
              <th>Category</th>
              <th>Request</th>
              <th>Assertions</th>
              <th>Review</th>
              <th>Rationale</th>
            </tr>
          </thead>
          <tbody>
            {response.cases.map((c) => (
              <tr key={c.id}>
                <td>{c.id}</td>
                <td>{c.category}</td>
                <td>{requestSummary(operation, c.request)}</td>
                <td>{c.assertions.length === 0 ? 'none — review' : c.assertions.map(assertionSummary).join(', ')}</td>
                <td>{c.requiresReview && <span className="badge offline">Needs review</span>}</td>
                <td>{c.rationale}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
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
  return (
    <section className="panel test-design">
      <h2>Test Design</h2>
      <p className="notice">Preview only — nothing executes in W2</p>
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
      {design.kind === 'result' && operation !== undefined && <Result operation={operation} response={design.response} />}
    </section>
  );
}
