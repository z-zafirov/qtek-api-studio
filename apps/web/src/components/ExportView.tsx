import type { ExportState } from '../state/studio-state.js';
import { ExportPanel } from './ExportPanel.js';
import { Card } from './ui/Card.js';

export interface ExportViewProps {
  canExport: boolean;
  exporting: boolean;
  exportState: ExportState;
  onExport: () => void;
}

export function ExportView({ canExport, exporting, exportState, onExport }: ExportViewProps) {
  return (
    <>
      <Card title="Export to Playwright" icon="export">
        <p>Turn the cases selected in Test Designer into a runnable Playwright API test file.</p>
        <button type="button" disabled={!canExport || exporting} onClick={onExport}>
          Export selected to Playwright
        </button>
      </Card>
      <ExportPanel exportState={exportState} />
    </>
  );
}
