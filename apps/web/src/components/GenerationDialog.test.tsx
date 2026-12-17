import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { initialSuiteState, suiteReducer, type GenerationForm } from '../state/suite-state.js';
import { fixtureCollection, getStation } from './fixtures.js';
import { GenerationDialogView, type GenerationDialogViewProps } from './GenerationDialog.js';

const noop = (): void => undefined;
const form = (patch: Partial<GenerationForm> = {}): GenerationForm => ({ ...initialSuiteState.generation.form, ...patch });
const render = (over: Partial<GenerationDialogViewProps> = {}): string =>
  renderToStaticMarkup(
    <GenerationDialogView
      open
      collection={fixtureCollection}
      environmentLabel="FALLBACK mock"
      selectedCount={0}
      form={form()}
      run={{ kind: 'idle' }}
      confirming={false}
      onChange={noop}
      onGenerate={noop}
      onConfirm={noop}
      onCancelConfirm={noop}
      onClose={noop}
      {...over}
    />,
  );

describe('GenerationDialog', () => {
  it('shows the collection and environment facts', () => {
    const html = render();
    expect(html).toContain('FALLBACK Charge-like');
    expect(html).toContain('0.0.0-fallback');
    expect(html).toContain('FALLBACK mock');
  });
  it('selected scope disabled with no selected operations', () => {
    expect(render()).toMatch(/<input[^>]*disabled[^>]*value="selected"/);
    expect(render({ selectedCount: 2, form: form({ scope: 'selected' }) })).not.toMatch(/<input[^>]*disabled[^>]*value="selected"/);
    expect(render({ selectedCount: 2 })).toContain('Selected operations (2)');
    expect(render()).toContain('Whole collection (2 operations)');
  });
  it('lists the collection tags with their operation counts', () => {
    const tagged = { ...fixtureCollection, operations: fixtureCollection.operations.map((o) => ({ ...o, tags: ['stations'] })) };
    expect(render({ collection: tagged })).toContain('stations (2)');
  });
  it('categories use the category labels and descriptions', () => {
    const html = render();
    for (const label of ['Positive', 'Negative', 'Boundary', 'Pairwise']) expect(html).toContain(label);
    expect(html).toContain('Valid input from documented examples.');
  });
  it('limits show the server maxima hint and the pre-estimate', () => {
    expect(render()).toContain('server maximum 100 operations / 500 cases per request');
    const many = { ...fixtureCollection, operations: Array.from({ length: 130 }, (_, i) => ({ ...getStation, id: `op${i}` })) };
    expect(render({ collection: many })).toContain('130 operations in scope; at most 100 are processed in this request');
    expect(render()).not.toContain('in scope; at most');
  });
  it('limits clamp to server maxima', () => {
    const s = suiteReducer(initialSuiteState, { type: 'generation-form-changed', patch: { maxOperations: 5000, maxCases: 9999 } });
    expect(render({ form: s.generation.form })).toMatch(/value="100"[^>]*max="100"|max="100"[^>]*value="100"/);
    expect(s.generation.form).toMatchObject({ maxOperations: 100, maxCases: 500 });
  });
  it('replace mode requires confirmation', () => {
    expect(render({ form: form({ mergeMode: 'replace-generated' }), confirming: true })).toContain(
      'Edited generated cases in scope will be overwritten by fresh generator output and need review again. Manual cases are never touched.',
    );
    expect(render()).not.toContain('will be overwritten');
    expect(render()).toContain('Merge (keep manual and edited cases)');
    expect(render()).toContain('Replace generated cases');
  });
  it('no API-call wording: says generation never calls the API', () => {
    expect(render()).toContain('Generation never calls the API. Generating is allowed even when execution is blocked.');
  });
  it('shows a progress line while loading and disables Generate', () => {
    const html = render({ run: { kind: 'loading', token: 1, operations: 7 } });
    expect(html).toContain('Generating test cases for 7 operations…');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Generate<\/button>/);
  });
  it('shows a failed generation', () => {
    expect(render({ run: { kind: 'error', error: { code: 'VALIDATION_FAILED', message: 'bad scope' } } })).toContain('bad scope');
  });
  it('is not rendered closed', () => {
    expect(render({ open: false })).not.toContain('Generation never calls');
  });
});
