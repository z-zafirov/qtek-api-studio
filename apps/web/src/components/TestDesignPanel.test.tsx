import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { initialSuiteState, suiteReducer, type SuiteAction, type SuiteState } from '../state/suite-state.js';
import { caseEligibility, caseListResponse, fixtureCollection, preflightResponse, storedCase } from './fixtures.js';
import { TestDesignPanel, type TestDesignPanelProps } from './TestDesignPanel.js';

const manual = storedCase({ id: 'tcr_000000000000000a', name: 'Manual one', origin: 'manual', generation: null });
const generated = storedCase({ id: 'tcr_000000000000000b', name: 'Generated one', generation: null, origin: 'manual' });
const ai = storedCase({ id: 'tcr_000000000000000c', name: 'AI one', generation: { kind: 'ai-proposal', generatedCaseId: 'ai_0123456789abcdef', environmentId: 'charge-fallback', categories: [], generatedAt: '2026-12-16T00:00:00.000Z' } });

const loaded = (selected: string[] = []): SuiteState => {
  const actions: SuiteAction[] = [
    { type: 'cases-load-started', token: 1 },
    { type: 'cases-loaded', token: 1, response: caseListResponse([manual, generated, ai]) },
    { type: 'eligibility-started', token: 2 },
    { type: 'eligibility-loaded', token: 2, response: preflightResponse([caseEligibility(manual), caseEligibility(generated), caseEligibility(ai, { executable: false, buckets: ['review-required'] })]) },
    { type: 'cases-toggled', ids: selected, selected: true },
  ];
  return actions.reduce(suiteReducer, initialSuiteState);
};

const render = (over: Partial<TestDesignPanelProps> = {}): string =>
  renderToStaticMarkup(
    <TestDesignPanel collection={fixtureCollection} suite={loaded()} authOf={() => undefined} dispatch={() => undefined} onSelectOperations={() => undefined} {...over} />,
  );

describe('TestDesignPanel', () => {
  it('shows an empty state without a collection', () => {
    const html = renderToStaticMarkup(<TestDesignPanel suite={loaded()} authOf={() => undefined} dispatch={() => undefined} onSelectOperations={() => undefined} />);
    expect(html).toContain('Test Design');
    expect(html).toContain('Open a collection');
    expect(html).not.toContain('Generate Test Cases');
  });
  it('explains that only selected cases run', () => {
    const html = render();
    expect(html).toContain('Only selected cases run, one at a time. Unreviewed cases are skipped.');
    expect(html).not.toContain('nothing executes');
  });
  it('renders one case checkbox per case', () => {
    const html = render({ suite: loaded([manual.id]) });
    for (const name of ['Manual one', 'Generated one', 'AI one']) expect(html).toContain(`aria-label="Select ${name}"`);
    // header + 1 group box + 3 case boxes + 4 category box in filter menus + selection toolbar
    expect(html.match(/aria-label="Select (Manual|Generated|AI) one"[^>]*/g)).toHaveLength(3);
    expect(html.match(/aria-label="Select Manual one"[^>]*checked=""/g)).toHaveLength(1);
  });
  it('AI-proposal origin rows have the same controls', () => {
    const html = render();
    expect(html).toContain('>AI proposal<');
    expect(html.match(/>View</g)).toHaveLength(3);
    expect(html.match(/>Delete</g)).toHaveLength(3);
  });
  it('orders toolbar, summary and table, and disables the buttons whose handler is not wired', () => {
    const html = render();
    expect(html.indexOf('Select API Operations')).toBeLessThan(html.indexOf('Total 3'));
    expect(html.indexOf('Total 3')).toBeLessThan(html.indexOf('class="test-case-table"'));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Generate Test Cases<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Run Selected \(0\)<\/button>/);
    expect(html).toContain('Run All Eligible (2)');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Select API Operations<\/button>/);
  });
  it('enables run buttons only with a handler and eligible cases, and renders the generation slot last', () => {
    const html = render({ suite: loaded([manual.id]), onRunSelected: () => undefined, onRunAllEligible: () => undefined, generationSlot: <p>last generation</p> });
    expect(html).toMatch(/<button[^>]*>Run Selected \(1\)<\/button>/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Run Selected/);
    expect(html.indexOf('last generation')).toBeGreaterThan(html.indexOf('class="test-case-table"'));
  });
  it('shows the notice and the load error', () => {
    const suite = suiteReducer(suiteReducer(loaded(), { type: 'suite-notice', notice: 'Deleted test definition; no API request was sent' }), { type: 'cases-load-started', token: 9 });
    const html = render({ suite: suiteReducer(suite, { type: 'cases-load-failed', token: 9, error: { code: 'NETWORK', message: 'down' } }) });
    expect(html).toContain('no API request was sent');
    expect(html).toContain('NETWORK');
  });
});
