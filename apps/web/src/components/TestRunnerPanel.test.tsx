import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { runDetail } from './fixtures.js';
import { TestRunnerPanel, type TestRunnerPanelProps } from './TestRunnerPanel.js';

const render = (over: Partial<TestRunnerPanelProps> = {}): string =>
  renderToStaticMarkup(
    <TestRunnerPanel
      selectedCount={2}
      eligibleCount={5}
      environment={{ id: 'charge-fallback', label: 'Fallback', status: 'enabled', verification: 'synthetic-fallback', mode: 'offline', allowedMethods: ['GET'] }}
      includeIntentionalFailure={false}
      canRunDemo
      running={false}
      run={{ kind: 'idle' }}
      onToggleIntentionalFailure={() => undefined}
      onRunSelected={() => undefined}
      onRunAllEligible={() => undefined}
      onRunDemo={() => undefined}
      onViewReports={() => undefined}
      {...over}
    />,
  );

describe('TestRunnerPanel', () => {
  it('summarises the suite scope: selected and eligible counts, environment, execution limits', () => {
    const html = render();
    expect(html).toContain('Selected cases: 2');
    expect(html).toContain('Eligible cases: 5');
    expect(html).toContain('Environment: Fallback · OFFLINE');
    expect(html).toContain('sequential');
  });
  it('the CH-07 opt-in lives in a collapsed, labelled legacy demo section', () => {
    const html = render();
    expect(html).toMatch(/<details>\s*<summary>Intentional-failure demo \(CH-07, legacy inline run\)<\/summary>/);
    expect(html).not.toContain('<details open');
    expect(html).toContain('does not use stored cases');
    expect(html).toContain('Intentional demonstration failure — not a confirmed QACraft Charge defect');
    expect(html).not.toContain('checked=""');
    expect(render({ includeIntentionalFailure: true })).toContain('checked=""');
  });
  it('Run Selected count and disabled with zero selected', () => {
    expect(render({ selectedCount: 0 })).toMatch(/<button[^>]*disabled=""[^>]*>Run Selected \(0\)<\/button>/);
    expect(render()).toMatch(/<button(?![^>]*disabled)[^>]*>Run Selected \(2\)<\/button>/);
    expect(render({ running: true })).toMatch(/<button[^>]*disabled=""[^>]*>Run Selected \(2\)<\/button>/);
  });
  it('Run All Eligible shows the eligible count and is disabled with none', () => {
    expect(render()).toMatch(/<button(?![^>]*disabled)[^>]*>Run All Eligible \(5\)<\/button>/);
    expect(render({ eligibleCount: 0 })).toMatch(/<button[^>]*disabled=""[^>]*>Run All Eligible \(0\)<\/button>/);
  });
  it('AI-proposal stored cases run like others', () => {
    expect(render({ selectedCount: 1 })).toMatch(/<button(?![^>]*disabled)[^>]*>Run Selected \(1\)<\/button>/);
  });
  it('the demo run button is disabled without an active operation', () => {
    expect(render({ canRunDemo: false })).toMatch(/<button[^>]*disabled=""[^>]*>Run CH-07 demo<\/button>/);
  });
  it('shows the error and the last run', () => {
    expect(render({ run: { kind: 'error', error: { code: 'RUN_IN_PROGRESS', message: 'busy' } } })).toContain('RUN_IN_PROGRESS');
    expect(render({ run: { kind: 'result', run: runDetail } })).toContain('Last run: 1 passed, 2 failed, 1 errors, 1 skipped.');
    expect(render({ run: { kind: 'result', run: runDetail } })).toContain('View report');
  });
});
