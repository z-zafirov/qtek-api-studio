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
      onToggleCase={() => undefined}
      onMarkReviewed={() => undefined}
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
  it('renders one case checkbox per case', () => {
    const html = render({ design: result(), selectedCaseIds: ['tc_fedcba9876543210'] });
    expect(html).toContain('aria-label="Select tc_0123456789abcdef"');
    expect(html).toContain('aria-label="Select tc_fedcba9876543210"');
    // 4 category boxes + 2 case boxes; the CH-07 box moved to the Test Runner
    expect(html.match(/type="checkbox"/g)).toHaveLength(6);
    expect(html.match(/checked=""/g)).toHaveLength(4 + 1);
  });
  it('Mark reviewed button only for unreviewed requiresReview cases; Reviewed badge after', () => {
    const before = render({ design: result() });
    expect(before.match(/>Mark reviewed</g)).toHaveLength(1);
    expect(before).not.toContain('Reviewed<');
    const after = render({ design: result(), reviewedCaseIds: ['tc_0123456789abcdef'] });
    expect(after).not.toContain('>Mark reviewed<');
    expect(after).toContain('<span class="badge live">Reviewed</span>');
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

  it('shows per-strategy counts, readable case names and no AI wording', () => {
    const html = render({ design: result() });
    expect(html).toContain('>1 case</span>');
    expect(html).toContain('>0 cases</span>');
    expect(html).toContain('<strong>page_size above maximum 100</strong>');
    expect(html).toContain('Rule-based generation (deterministic)');
    expect(html).not.toMatch(/\bAI\b/);
  });
  it('states what was designed and what was executed for pairwise', () => {
    const html = render({ design: result() });
    expect(html).toContain('Designed combinations: 4');
    expect(html).toContain('Executed: not run yet');
    expect(render({ design: result(), pairwiseExecuted: 3 })).toContain('Executed: 3');
  });

  describe('accepted AI proposals', () => {
    const accepted = aiAssistResponse.proposedTests;
    it('renders them as labelled rows with the same select, Needs review and Mark reviewed controls', () => {
      const html = render({ design: result(), acceptedProposals: accepted });
      expect(html).toContain('aria-label="Select ai_0123456789abcdef"');
      expect(html).toContain('<span class="badge offline">AI proposal</span>');
      expect(html.match(/<tr class="ai-case">/g)).toHaveLength(accepted.length);
      expect(html.match(/>Mark reviewed</g)).toHaveLength(2);
      const reviewed = render({ design: result(), acceptedProposals: accepted, reviewedCaseIds: ['ai_0123456789abcdef'] });
      expect(reviewed.match(/>Mark reviewed</g)).toHaveLength(1);
    });
    it('shows the table even before a design result exists; Run controls stay in the Test Runner', () => {
      const html = render({ acceptedProposals: accepted, selectedCaseIds: ['ai_0123456789abcdef'] });
      expect(html).toContain('AI proposal');
      expect(html).toContain('aria-label="Select ai_0123456789abcdef"');
      expect(render()).not.toContain('Run selected');
    });
  });
});
