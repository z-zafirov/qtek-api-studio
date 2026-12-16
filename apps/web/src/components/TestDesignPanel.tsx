import type { ApiOperation, GenerateTestsResponse, TestCase, TestCategory } from '@studio/contracts';
import { Fragment } from 'react';
import { ALL_TEST_CATEGORIES, assertionSummary, CATEGORY_LABEL, caseTitle, requestSummary, type StudioState } from '../state/studio-state.js';
import { Card } from './ui/Card.js';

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
  /** Non-skipped pairwise results of the last run for this operation; undefined when it was not run. */
  pairwiseExecuted?: number;
  onToggleCase: (id: string) => void;
  onMarkReviewed: (id: string) => void;
}

type CaseControls = Pick<TestDesignPanelProps, 'selectedCaseIds' | 'reviewedCaseIds' | 'onToggleCase' | 'onMarkReviewed'>;

const MAX_WARNINGS_SHOWN = 20;

const CATEGORY_DESCRIPTION: Record<TestCategory, string> = {
  positive: 'Valid input from documented examples.',
  negative: 'One documented constraint broken.',
  boundary: 'Values at documented limits.',
  pairwise: 'Pairs of documented factor values.',
};

const DATA_LABELS: Record<GenerateTestsResponse['dataClass'], string> = {
  synthetic: 'FALLBACK (synthetic)',
  live: 'Live spec (Charge demo, not E2-verified)',
  'local-file': 'Local file',
};

interface PairwiseCounts {
  generated: number;
  selected: number;
  executed?: number;
}

function Pairwise({ report, counts }: { report: NonNullable<GenerateTestsResponse['pairwise']>; counts: PairwiseCounts }) {
  const synthetic = report.source === 'synthetic-fixture';
  return (
    <section className="pairwise">
      <h3>Pairwise</h3>
      <p className={synthetic ? 'badge offline' : 'badge'}>{synthetic ? 'SYNTHETIC FIXTURE — FALLBACK, not a Charge schema' : 'Documented factors'}</p>
      <p>{report.label}</p>
      <dl className="pairwise-stats">
        <div>{`Factor source: ${synthetic ? 'demonstration (synthetic fixture)' : 'documented factors'}`}</div>
        <div>{`Designed combinations: ${report.rows.length}`}</div>
        <div>{`Pair coverage ${report.covered}/${report.required}`}</div>
        <div>{`Generated pairwise cases: ${counts.generated}`}</div>
        <div>{`Selected for run: ${counts.selected}`}</div>
        <div>{`Executed: ${counts.executed ?? 'not run yet'}`}</div>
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

function CaseTable({ operation, cases, accepted, controls }: { operation: ApiOperation; cases: TestCase[]; accepted: TestCase[]; controls: CaseControls }) {
  if (cases.length === 0 && accepted.length === 0) return null;
  const rows = [...cases.map((testCase) => ({ testCase, ai: false })), ...accepted.map((testCase) => ({ testCase, ai: true }))];
  return (
    <table className="test-table">
      <thead>
        <tr>
          <th>Run</th>
          <th>Case</th>
          <th>Request</th>
          <th>Assertions</th>
          <th>Review</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ testCase: c, ai }) => (
          <Fragment key={c.id}>
            <tr {...(ai ? { className: 'ai-case' } : {})}>
              <td>
                <input
                  type="checkbox"
                  aria-label={`Select ${c.id}`}
                  checked={controls.selectedCaseIds.includes(c.id)}
                  onChange={() => controls.onToggleCase(c.id)}
                />
              </td>
              <td>
                <strong>{caseTitle(c)}</strong>
                <br />
                <span className="muted">{`${CATEGORY_LABEL[c.category]} · ${c.id}`}</span>
                {ai && <> <span className="badge offline">AI proposal</span></>}
              </td>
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
            </tr>
            <tr>
              <td />
              <td colSpan={4}>
                <details>
                  <summary>Details</summary>
                  <p>{c.rationale}</p>
                  <ul>
                    {c.assertions.map((a, i) => (
                      <li key={i}>{assertionSummary(a)}</li>
                    ))}
                  </ul>
                </details>
              </td>
            </tr>
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

function Result({ operation, response, accepted, controls, executed }: { operation: ApiOperation; response: GenerateTestsResponse; accepted: TestCase[]; controls: CaseControls; executed?: number }) {
  const shown = response.warnings.slice(0, MAX_WARNINGS_SHOWN);
  const hidden = response.warnings.length - shown.length;
  const pairwiseCases = response.cases.filter((c) => c.category === 'pairwise');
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
      {response.pairwise !== undefined && (
        <Pairwise
          report={response.pairwise}
          counts={{
            generated: pairwiseCases.length,
            selected: pairwiseCases.filter((c) => controls.selectedCaseIds.includes(c.id)).length,
            ...(executed === undefined ? {} : { executed }),
          }}
        />
      )}
    </>
  );
}

const caseCount = (n: number): string => `${n} ${n === 1 ? 'case' : 'cases'}`;

export function TestDesignPanel(props: TestDesignPanelProps) {
  const { operation, design } = props;
  const cases = design.kind === 'result' ? design.response.cases : undefined;
  const accepted = props.acceptedProposals ?? [];
  return (
    <Card title="Test Design" icon="designer" className="test-design">
      <p className="notice">Only selected cases run, one at a time. Unreviewed cases are skipped. Rule-based generation (deterministic).</p>
      {operation === undefined ? (
        <p>Select an operation to design tests.</p>
      ) : (
        <div className="strategy-grid">
          {ALL_TEST_CATEGORIES.map((category) => (
            <label key={category} className="strategy-card">
              <input type="checkbox" checked={props.categories.includes(category)} onChange={() => props.onToggleCategory(category)} />
              <strong>{CATEGORY_LABEL[category]}</strong>
              <span className="hint">{CATEGORY_DESCRIPTION[category]}</span>
              {cases !== undefined && <span className="count muted">{caseCount(cases.filter((c) => c.category === category).length)}</span>}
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
        design.kind === 'result' ? (
          <Result operation={operation} response={design.response} accepted={accepted} controls={props} {...(props.pairwiseExecuted === undefined ? {} : { executed: props.pairwiseExecuted })} />
        ) : (
          <CaseTable operation={operation} cases={[]} accepted={accepted} controls={props} />
        )
      )}
    </Card>
  );
}
