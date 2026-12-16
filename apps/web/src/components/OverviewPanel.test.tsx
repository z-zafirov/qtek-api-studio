import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { aiMockStatus, fixtureCollection, runDetail } from './fixtures.js';
import { OverviewPanel, type OverviewPanelProps } from './OverviewPanel.js';

const render = (over: Partial<OverviewPanelProps> = {}): string =>
  renderToStaticMarkup(<OverviewPanel run={{ kind: 'idle' }} importSlot={<p>IMPORT SLOT</p>} onNavigate={() => undefined} {...over} />);

describe('OverviewPanel', () => {
  it('invites an import when there is no collection, with no empty panels', () => {
    const html = render();
    expect(html).toContain('Your API quality starts here.');
    expect(html).toContain('Import. Design. Execute. Analyze. Automate.');
    expect(html).toContain('IMPORT SLOT');
    expect(html.match(/<li/g)).toHaveLength(4);
    expect(html).not.toMatch(/>(Request|Response|Run Summary)</);
  });
  it('shows the spec and the next steps before a run', () => {
    const html = render({ collection: fixtureCollection, importWarnings: 2 });
    expect(html).toContain('FALLBACK Charge-like');
    expect(html).toContain('SYNTHETIC');
    expect(html).toContain('2 import warnings');
    expect(html).not.toContain('Execution overview');
    expect(html).not.toContain('IMPORT SLOT');
  });
  it('takes every metric from the run report', () => {
    const { report } = runDetail;
    const percent = (value: number | null): string => `${((value ?? NaN) * 100).toFixed(1)}%`;
    const html = render({ collection: fixtureCollection, run: { kind: 'result', run: runDetail } });
    expect(html).toContain('Execution overview');
    for (const value of [report.counts.passed, report.counts.failed, percent(report.passRate.value), `${report.durationMs.toFixed(0)} ms`]) {
      expect(html).toContain(`<p class="kpi-value">${value}</p>`);
    }
    expect(html).toContain(`<p class="kpi-value">${report.counts.failed}</p><p class="muted">${report.counts.errors} error</p>`);
    expect(html).toContain(`${report.operationCoverage.executed} of ${report.operationCoverage.imported} imported operations`);
    expect(html).toContain(`aria-valuenow="${(report.operationCoverage.value ?? NaN) * 100}"`);
    expect(html).toContain('Corporate AI is not configured.');
    expect(html).not.toContain('another collection');
    expect(render({ collection: { ...fixtureCollection, id: 'col_2' }, run: { kind: 'result', run: runDetail } })).toContain('Run belongs to another collection');
  });
  it('shows the AI state the server reports next to a run', () => {
    const html = render({ collection: fixtureCollection, run: { kind: 'result', run: runDetail }, aiMode: 'mock', aiStatus: { kind: 'ok', status: aiMockStatus } });
    expect(html).toContain('MOCK');
    expect(html).not.toContain('Corporate AI is not configured');
  });
});
