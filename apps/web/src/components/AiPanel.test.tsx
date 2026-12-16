import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AiState } from '../state/studio-state.js';
import { AI_UNAVAILABLE } from './AiAssistantCard.js';
import { aiAssistResponse, aiDisabledStatus, aiMockStatus, aiPreview, getStation, runDetail } from './fixtures.js';
import { AiPanel, type AiPanelProps } from './AiPanel.js';

const coverageRequest = { action: 'coverage-suggestions', collectionId: 'col_1', operationId: 'getStation', environmentId: 'charge-fallback' } as const;
const failed = runDetail.results.filter((r) => r.verdict === 'failed' || r.verdict === 'error');
const render = (over: Partial<AiPanelProps> = {}): string =>
  renderToStaticMarkup(
    <AiPanel
      status={{ kind: 'ok', status: aiMockStatus }}
      operation={getStation}
      coverageRequest={coverageRequest}
      runId={runDetail.id}
      failedResults={failed}
      preview={{ kind: 'idle' }}
      assist={{ kind: 'idle' }}
      contextFrom="preview"
      acceptedIds={[]}
      canRequest
      onPreview={() => undefined}
      onAssist={() => undefined}
      onAccept={() => undefined}
      {...over}
    />,
  );
const assistResult = (over: Partial<typeof aiAssistResponse> = {}): AiState['assist'] => ({ kind: 'result', result: { ...aiAssistResponse, ...over } });

describe('AiPanel', () => {
  it('always shows the mode; mock is labelled MOCK with its limitations', () => {
    const html = render();
    expect(html).toContain('AI mode: mock');
    expect(html).toContain('<span class="badge offline">MOCK</span>');
    expect(html).toContain('not produced by an AI model');
    expect(html).not.toContain('Not implemented');
  });
  it('shows loading and error states for the status', () => {
    expect(render({ status: { kind: 'loading' } })).toContain('AI mode loading…');
    const html = render({ status: { kind: 'error', error: { code: 'NETWORK', message: 'Backend unreachable' } } });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Backend unreachable');
    expect(html).toContain('AI mode: unknown — nothing is sent');
  });
  it('disabled mode says nothing is sent, disables the send buttons and keeps the preview enabled', () => {
    const html = render({ status: { kind: 'ok', status: aiDisabledStatus } });
    expect(html).toContain('AI mode: disabled');
    expect(html).toContain('AI is disabled — nothing is sent');
    expect(html).toMatch(/<button type="button" disabled="">Ask for suggestions<\/button>/);
    expect(html).toMatch(/<button type="button" disabled="">Analyze<\/button>/);
    expect(html).toMatch(/<button type="button">Preview what is sent<\/button>/);
  });
  it.each([
    ['disabled', aiDisabledStatus],
    ['refused live', { ...aiDisabledStatus, mode: 'live', label: 'LIVE' } as const],
  ])('marks %s AI as inactive with the unavailable wording', (_name, status) => {
    const html = render({ status: { kind: 'ok', status } });
    expect(html).toContain('class="card ai inactive"');
    expect(html).toContain(AI_UNAVAILABLE);
  });
  it('does not call an available provider unavailable', () => {
    const html = render();
    expect(html).toContain('class="card ai"');
    expect(html).not.toContain(AI_UNAVAILABLE);
  });
  it('disables every request while one is in flight', () => {
    const html = render({ canRequest: false });
    expect(html).toMatch(/<button type="button" disabled="">Preview what is sent<\/button>/);
    expect(html).toMatch(/<button type="button" disabled="">Ask for suggestions<\/button>/);
  });
  it('lists the failed results for failure analysis', () => {
    const html = render();
    expect(html).toContain('Failure analysis');
    for (const r of failed) expect(html).toContain(r.testCaseId);
  });
  it('shows the "What is sent" context as JSON, from the preview', () => {
    const html = render({ preview: { kind: 'result', result: aiPreview } });
    expect(html).toContain('What is sent');
    expect(html).toContain('<pre');
    expect(html).toContain('&quot;kind&quot;: &quot;coverage-suggestions&quot;');
  });
  it('shows the context of the result that finished last, not an older one', () => {
    const other = { ...aiPreview, context: { ...aiPreview.context, environmentId: 'env-from-preview' } };
    const both = { assist: assistResult(), preview: { kind: 'result', result: other } } as const;
    expect(render({ ...both, contextFrom: 'preview' })).toContain('env-from-preview');
    expect(render({ ...both, contextFrom: 'assist' })).not.toContain('env-from-preview');
  });
  it('shows the summary, suggestions, a proposal with Needs review and Accept, and the rejected reasons', () => {
    const html = render({ assist: assistResult() });
    expect(html).toContain('MOCK coverage suggestions for GET');
    expect(html).toContain('MOCK: documented status codes: 200, 404');
    expect(html).toContain('ai_0123456789abcdef');
    expect(html).toContain('status 200');
    expect(html).toContain('Needs review');
    expect(html).toMatch(/<button type="button">Add as test case \(review required\)<\/button>/);
    expect(html).toContain('Rejected proposals');
    expect(html).toContain('Proposals may not set headers');
  });
  it('Accept says review required and shows Added for adopted ids', () => {
    const html = render({ assist: assistResult(), acceptedIds: ['ai_0123456789abcdef'] });
    expect(html).toMatch(/<button type="button" disabled="">Added<\/button>/);
    expect(html).not.toContain('Add as test case (review required)');
    expect(render({ assist: assistResult() })).toContain('Add as test case (review required)');
  });
  it('shows the error envelope message for AI_DISABLED, AI_UNAVAILABLE and AI_OUTPUT_INVALID', () => {
    for (const code of ['AI_DISABLED', 'AI_UNAVAILABLE', 'AI_OUTPUT_INVALID']) {
      const html = render({ assist: { kind: 'error', error: { code, message: `message for ${code}` } } });
      expect(html).toContain('role="alert"');
      expect(html).toContain(`message for ${code}`);
    }
  });
  it('renders untrusted text escaped', () => {
    const html = render({ assist: assistResult({ summary: 'MOCK <script>alert(1)</script>', suggestions: ['<img src=x onerror=alert(1)>'] }) });
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
  });
});
