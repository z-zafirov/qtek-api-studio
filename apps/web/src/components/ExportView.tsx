import { MAX_EXPORT_CASES, type ExportState } from '../state/studio-state.js';
import { ExportPanel } from './ExportPanel.js';
import { Card } from './ui/Card.js';

export interface ExportViewProps {
  /** Stored cases ticked in Test Designer. */
  selectedCount: number;
  exporting: boolean;
  exportState: ExportState;
  onExport: () => void;
}

export function ExportView({ selectedCount, exporting, exportState, onExport }: ExportViewProps) {
  const tooMany = selectedCount > MAX_EXPORT_CASES;
  const canExport = selectedCount >= 1 && !tooMany;
  return (
    <>
      <Card title="Export to Playwright" icon="export">
        <p>Turn the stored cases selected in Test Designer into a runnable Playwright API test file.</p>
        <p className="muted">{selectedCount === 0 ? 'Select stored cases in Test Designer to export them.' : `${selectedCount} stored ${selectedCount === 1 ? 'case' : 'cases'} selected`}</p>
        {tooMany && (
          <p className="notice" role="status">
            {`Export takes at most ${MAX_EXPORT_CASES} cases; ${selectedCount} selected`}
          </p>
        )}
        <button type="button" disabled={!canExport || exporting} onClick={onExport}>
          Export selected to Playwright
        </button>
      </Card>
      <ExportPanel exportState={exportState} />
    </>
  );
}
