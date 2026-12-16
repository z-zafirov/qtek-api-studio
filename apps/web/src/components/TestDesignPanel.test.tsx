import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { TestCategory } from '@studio/contracts';
import type { StudioState } from '../state/studio-state.js';
import { aiAssistResponse, generateResponse, getStation } from './fixtures.js';
import { TestDesignPanel } from './TestDesignPanel.js';

const ALL: TestCategory[] = ['positive', 'negative', 'boundary', 'pairwise'];
type Over = Partial<Omit<Parameters<typeof TestDesignPanel>[0], 'operation'>> & { withoutOperation?: boolean };
const render = ({ withoutOperation = false, ...over }: Over = {}): string =>
  renderToStaticMarkup(
    <TestDesignPanel
      {...(withoutOperation ? {} : { operation: getStation })}
      categories={ALL}
      canGenerate
      design={{ kind: 'idle' }}
      onToggleCategory={() => undefined}
      onGenerate={() => undefined}
      selectedCaseIds={[]}
      reviewedCaseIds={[]}
      includeIntentionalFailure={false}
      canRun={false}
      running={false}
      canExport={false}
      exporting={false}
      onToggleCase={() => undefined}
      onMarkReviewed={() => undefined}
      onToggleIntentionalFailure={() => undefined}
      onRun={() => undefined}
      onExport={() => undefined}
      {...over}
    />,
  );
const result = (response = generateResponse): StudioState['design'] => ({ kind: 'result', response });

describe('TestDesignPanel', () => {
  it('shows an empty state without an operation, with Generate disabled', () => {
    const html = render({ withoutOperation: true, canGenerate: false });
    expect(html).toContain('Test Design');
    expect(html).toContain('Select an operation');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Generate<\/button>/);
  });
  it('explains that only selected cases run', () => {
    const html = render({ design: result() });
    expect(html).toContain('Only selected cases run, one at a time. Unreviewed cases are skipped.');
    expect(html).not.toContain('nothing executes');
  });
  it('renders one case checkbox per case plus the demo checkbox', () => {
    const html = render({ design: result(), selectedCaseIds: ['tc_fedcba9876543210'] });
    expect(html).toContain('aria-label="Select tc_0123456789abcdef"');
    expect(html).toContain('aria-label="Select tc_fedcba9876543210"');
    // 4 category boxes + 2 case boxes + the demo box
    expect(html.match(/type="checkbox"/g)).toHaveLength(7);
    expect(html).toContain('Add CH-07 intentional failure (demo, not a Charge defect)');
    expect(html.match(/checked=""/g)).toHaveLength(4 + 1);
    expect(render({ design: result(), includeIntentionalFailure: true }).match(/checked=""/g)).toHaveLength(4 + 1);
  });
  it('Mark reviewed button only for unreviewed requiresReview cases; Reviewed badge after', () => {
    const before = render({ design: result() });
    expect(before.match(/>Mark reviewed</g)).toHaveLength(1);
    expect(before).not.toContain('Reviewed<');
    const after = render({ design: result(), reviewedCaseIds: ['tc_0123456789abcdef'] });
    expect(after).not.toContain('>Mark reviewed<');
    expect(after).toContain('<span class="badge live">Reviewed</span>');
  });
  it('Run button shows the count and is disabled when canRun is false or running', () => {
    expect(render({ design: result(), canRun: false, selectedCaseIds: [] })).toMatch(/<button[^>]*disabled=""[^>]*>Run selected \(0\)<\/button>/);
    expect(render({ design: result(), canRun: true, selectedCaseIds: ['a', 'b'] })).toMatch(/<button(?![^>]*disabled)[^>]*>Run selected \(2\)<\/button>/);
    expect(render({ design: result(), canRun: true, running: true, selectedCaseIds: ['a'] })).toMatch(/<button[^>]*disabled=""[^>]*>Run selected \(1\)<\/button>/);
  });
  it('reflects the selected categories in the checkboxes', () => {
    const html = render({ categories: ['positive', 'pairwise'] });
    expect(html.match(/type="checkbox"/g)).toHaveLength(4);
    expect(html.match(/checked=""/g)).toHaveLength(2);
    expect(html).toMatch(/<button[^>]*>Generate<\/button>/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Generate/);
  });
  it('disables Generate while loading and cannot-generate', () => {
    expect(render({ design: { kind: 'loading' } })).toMatch(/<button[^>]*disabled=""[^>]*>Generat/);
    expect(render({ canGenerate: false })).toMatch(/<button[^>]*disabled=""[^>]*>Generate<\/button>/);
  });
  it('renders each case with summary, assertions, review badge and rationale', () => {
    const html = render({ design: result() });
    expect(html).toContain('tc_0123456789abcdef');
    expect(html).toContain('positive');
    expect(html).toContain('GET /fallback/v1/stations/{stationId}');
    expect(html).toContain('status 200');
    expect(html).toContain('schema (openapi-3.0)');
    expect(html).toContain('Needs review');
    expect(html.match(/Needs review/g)).toHaveLength(1);
    expect(html).toContain('required path.stationId has no example');
    expect(html).toContain('GET /fallback/v1/stations/a?page_size=101');
    expect(html).toContain('none — review');
  });
  it('labels the data class', () => {
    expect(render({ design: result() })).toContain('FALLBACK (synthetic)');
    expect(render({ design: result({ ...generateResponse, dataClass: 'live' }) })).toContain('Live spec (Charge demo, not E2-verified)');
    expect(render({ design: result({ ...generateResponse, dataClass: 'local-file' }) })).toContain('Local file');
  });
  it('lists warnings, capped at 20 with a more line', () => {
    const warnings = Array.from({ length: 25 }, (_, i) => ({ code: 'requires-review' as const, message: `w${i}` }));
    const html = render({ design: result({ ...generateResponse, warnings }) });
    expect(html).toContain('w19');
    expect(html).not.toContain('w20<');
    expect(html).toContain('…and 5 more');
    expect(render({ design: result() })).toContain('synthetic-pairwise');
  });
  it('shows the synthetic pairwise fixture as not a Charge schema with 12/12 coverage', () => {
    const html = render({ design: result() });
    expect(html).toContain('SYNTHETIC FIXTURE — FALLBACK, not a Charge schema');
    expect(html).toContain('12/12');
    expect(html).toContain('<td>0</td><td>1</td><td>1</td>');
  });
  it('lists missing pairs and the documented source label', () => {
    const pairwise = { ...(generateResponse.pairwise as NonNullable<typeof generateResponse.pairwise>), source: 'documented' as const, label: 'Documented enum/boolean parameters of op', covered: 9, missing: ['A=1|B=1'] };
    const html = render({ design: result({ ...generateResponse, pairwise }) });
    expect(html).toContain('Documented factors');
    expect(html).not.toContain('SYNTHETIC FIXTURE');
    expect(html).toContain('9/12');
    expect(html).toContain('A=1|B=1');
  });
  it('renders an error alert', () => {
    const html = render({ design: { kind: 'error', error: { code: 'UNKNOWN_ENVIRONMENT', message: 'Unknown environment' } } });
    expect(html).toContain('role="alert"');
    expect(html).toContain('UNKNOWN_ENVIRONMENT');
    expect(html).toContain('Unknown environment');
  });

  it('the Export button is disabled unless an export is possible and none is running', () => {
    const button = (over: Over) => render({ design: result(), ...over }).match(/<button[^>]*>Export selected to Playwright<\/button>/)?.[0] ?? '';
    expect(button({ canExport: false })).toContain('disabled=""');
    expect(button({ canExport: true, exporting: true })).toContain('disabled=""');
    expect(button({ canExport: true })).not.toContain('disabled');
  });

  describe('accepted AI proposals', () => {
    const accepted = aiAssistResponse.proposedTests;
    it('renders them as labelled rows with the same select, Needs review and Mark reviewed controls', () => {
      const html = render({ design: result(), acceptedProposals: accepted });
      expect(html).toContain('aria-label="Select ai_0123456789abcdef"');
      expect(html).toContain('<span class="badge offline">AI proposal</span>');
      expect(html.match(/>Mark reviewed</g)).toHaveLength(2);
      const reviewed = render({ design: result(), acceptedProposals: accepted, reviewedCaseIds: ['ai_0123456789abcdef'] });
      expect(reviewed.match(/>Mark reviewed</g)).toHaveLength(1);
    });
    it('shows the table and the Run controls even before a design result exists', () => {
      const html = render({ acceptedProposals: accepted, canRun: true, selectedCaseIds: ['ai_0123456789abcdef'] });
      expect(html).toContain('AI proposal');
      expect(html).toContain('Run selected (1)');
      expect(render()).not.toContain('Run selected');
    });
  });
});
