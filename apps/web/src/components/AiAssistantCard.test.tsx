import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AI_UNAVAILABLE, AiAssistantCard } from './AiAssistantCard.js';
import { aiDisabledStatus, aiMockStatus } from './fixtures.js';

describe('AiAssistantCard', () => {
  it('states that AI is unavailable and offers no controls', () => {
    const html = renderToStaticMarkup(<AiAssistantCard aiMode="disabled" />);
    expect(html.match(/Corporate AI is not configured\. AI-assisted test design and failure analysis are currently unavailable\./g)).toHaveLength(1);
    expect(html).toContain('Reported AI mode: disabled');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<input');
  });
  it('reports an available mock provider instead of the unavailable wording', () => {
    const html = renderToStaticMarkup(<AiAssistantCard aiMode="mock" status={{ kind: 'ok', status: aiMockStatus }} />);
    expect(html).toContain('<span class="badge offline">MOCK</span>');
    expect(html).toContain('Reported AI mode: mock');
    expect(html).not.toContain('Corporate AI is not configured');
    expect(html).not.toContain('inactive');
  });
  it('keeps the unavailable wording when the status says so', () => {
    const html = renderToStaticMarkup(<AiAssistantCard aiMode="disabled" status={{ kind: 'ok', status: aiDisabledStatus }} />);
    expect(html).toContain(AI_UNAVAILABLE);
    expect(html).toContain('class="card ai inactive"');
  });
  it('claims neither availability nor absence while the status is unknown', () => {
    const loading = renderToStaticMarkup(<AiAssistantCard aiMode="mock" status={{ kind: 'loading' }} />);
    expect(loading).toContain('AI mode loading…');
    expect(loading).not.toContain('Corporate AI is not configured');
    const failed = renderToStaticMarkup(<AiAssistantCard status={{ kind: 'error', error: { code: 'NETWORK', message: 'm' } }} />);
    expect(failed).toContain('AI mode: unknown — nothing is sent');
    expect(failed).not.toContain('Corporate AI is not configured');
  });
});
