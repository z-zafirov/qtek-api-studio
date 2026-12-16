import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { runDetail } from './fixtures.js';
import { TestRunnerPanel, type TestRunnerPanelProps } from './TestRunnerPanel.js';

const render = (over: Partial<TestRunnerPanelProps> = {}): string =>
  renderToStaticMarkup(
    <TestRunnerPanel
      selectedCount={2}
      environment={{ id: 'charge-fallback', label: 'Fallback', status: 'enabled', verification: 'synthetic-fallback', mode: 'offline', allowedMethods: ['GET'] }}
      hasDesign
      includeIntentionalFailure={false}
      canRun
      running={false}
      run={{ kind: 'idle' }}
      onToggleIntentionalFailure={() => undefined}
      onRun={() => undefined}
      onViewReports={() => undefined}
      {...over}
    />,
  );

describe('TestRunnerPanel', () => {
  it('summarises what will run, with CH-07 opt-in and labelled', () => {
    const html = render();
    expect(html).toContain('Selected cases: 2');
    expect(html).toContain('Environment: Fallback · OFFLINE');
    expect(html).toContain('sequential');
    expect(html).toContain('Intentional demonstration failure — not a confirmed QACraft Charge defect');
    expect(html).not.toContain('checked=""');
    expect(render({ includeIntentionalFailure: true })).toContain('checked=""');
  });
  it('Run button shows the count and is disabled when canRun is false or running', () => {
    expect(render({ canRun: false, selectedCount: 0 })).toMatch(/<button[^>]*disabled=""[^>]*>Run selected \(0\)<\/button>/);
    expect(render()).toMatch(/<button(?![^>]*disabled)[^>]*>Run selected \(2\)<\/button>/);
    expect(render({ running: true })).toMatch(/<button[^>]*disabled=""[^>]*>Run selected \(2\)<\/button>/);
  });
  it('runs a selection made only of accepted AI proposals', () => {
    expect(render({ selectedCount: 1 })).toMatch(/<button(?![^>]*disabled)[^>]*>Run selected \(1\)<\/button>/);
  });
  it('shows the error and the last run', () => {
    expect(render({ run: { kind: 'error', error: { code: 'RUN_IN_PROGRESS', message: 'busy' } } })).toContain('RUN_IN_PROGRESS');
    expect(render({ run: { kind: 'result', run: runDetail } })).toContain('Last run: 1 passed, 2 failed, 1 errors, 1 skipped.');
  });
});
