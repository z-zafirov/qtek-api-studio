import type { AiMode, ApiCollection, TestRunDetail } from '@studio/contracts';
import type { ReactNode } from 'react';
import { CATEGORY_LABEL, type AiState, type RunState, type StudioView } from '../state/studio-state.js';
import { AiAssistantCard } from './AiAssistantCard.js';
import { CollectionSummaryCard } from './CollectionSummaryCard.js';
import { CoverageCard } from './CoverageCard.js';
import { ReportKpis } from './ReportKpis.js';
import { Card } from './ui/Card.js';
import { VerdictIcon } from './VerdictIcon.js';

const MAX_ROWS = 10;
const STEPS = ['Import spec', 'Design tests', 'Run tests', 'Analyze & export'];

export interface OverviewPanelProps {
  collection?: ApiCollection;
  run: RunState;
  importSlot: ReactNode;
  importWarnings?: number;
  aiMode?: AiMode;
  aiStatus?: AiState['status'];
  /** Stored-case counts by origin from the suite list; absent until the list has loaded. */
  designed?: { generated: number; manual: number; modified: number };
  onNavigate: (view: StudioView) => void;
}

function Workflow({ done }: { done: number }) {
  return (
    <ol className="workflow">
      {STEPS.map((step, i) => (
        <li key={step} {...(i < done ? { className: 'done' } : {})}>
          {step}
          {i < done && <span className="muted"> (done)</span>}
        </li>
      ))}
    </ol>
  );
}

function Designed({ counts }: { counts: NonNullable<OverviewPanelProps['designed']> }) {
  return <p className="muted">{`Stored cases (designed): ${counts.generated} generated · ${counts.manual} manual · ${counts.modified} modified`}</p>;
}

function ImportWarnings({ count, onNavigate }: { count: number; onNavigate: OverviewPanelProps['onNavigate'] }) {
  if (count === 0) return null;
  return (
    <p className="notice">
      {`${count} import warnings. `}
      <button type="button" className="link" onClick={() => onNavigate('collections')}>
        View in Collections
      </button>
    </p>
  );
}

function Execution({ run, collection, onNavigate }: { run: TestRunDetail; collection: ApiCollection; onNavigate: OverviewPanelProps['onNavigate'] }) {
  const { report } = run;
  return (
    <>
      <div>
        <h2>Execution overview</h2>
        <p>
          {`${collection.title} · v${collection.version} `}
          <span className={report.dataSource.kind === 'live' ? 'marker live' : 'marker synthetic'}>{report.dataSource.kind === 'live' ? 'LIVE' : 'SYNTHETIC'}</span>
        </p>
        {run.collectionId !== collection.id && <p className="muted">Run belongs to another collection</p>}
      </div>
      <ReportKpis report={report} />
      <CoverageCard coverage={report.operationCoverage} />
      <Card title="Results">
        <ul className="result-list">
          {run.results.slice(0, MAX_ROWS).map((r) => (
            <li key={r.testCaseId}>
              <VerdictIcon verdict={r.verdict} />
              <span className="grow">
                <strong>{`${CATEGORY_LABEL[r.category]} case`}</strong> <span className="muted">{`${r.method} ${r.path} · ${r.durationMs.toFixed(1)} ms`}</span>
              </span>
              <span>{r.statusCode === undefined ? 'No HTTP status' : `HTTP ${r.statusCode}`}</span>
              <span className={`verdict ${r.verdict}`}>{r.verdict}</span>
            </li>
          ))}
        </ul>
        <button type="button" className="link" onClick={() => onNavigate('reports')}>
          View all in Reports
        </button>
      </Card>
    </>
  );
}

export function OverviewPanel({ collection, run, importSlot, importWarnings = 0, aiMode, aiStatus, designed, onNavigate }: OverviewPanelProps) {
  if (collection === undefined) {
    return (
      <>
        <div className="hero">
          <h2>Your API quality starts here.</h2>
          <p>Import. Design. Execute. Analyze. Automate.</p>
        </div>
        {importSlot}
        <Workflow done={0} />
      </>
    );
  }
  if (run.kind === 'result') {
    return (
      <>
        <ImportWarnings count={importWarnings} onNavigate={onNavigate} />
        <Execution run={run.run} collection={collection} onNavigate={onNavigate} />
        {designed !== undefined && <Designed counts={designed} />}
        <AiAssistantCard {...(aiMode === undefined ? {} : { aiMode })} {...(aiStatus === undefined ? {} : { status: aiStatus })} />
      </>
    );
  }
  return (
    <>
      <ImportWarnings count={importWarnings} onNavigate={onNavigate} />
      <CollectionSummaryCard collection={collection} />
      {designed !== undefined && <Designed counts={designed} />}
      <Workflow done={1} />
      {run.kind === 'loading' && <p className="spinner">Running…</p>}
      {run.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{run.error.code}</strong>: {run.error.message}
        </div>
      )}
      <div className="row">
        <span>Next:</span>
        <button type="button" onClick={() => onNavigate('designer')}>
          Design tests
        </button>
        <button type="button" className="secondary" onClick={() => onNavigate('client')}>
          Try a request
        </button>
      </div>
    </>
  );
}
