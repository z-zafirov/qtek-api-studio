import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AiAssistantCard } from './AiAssistantCard.js';

describe('AiAssistantCard', () => {
  it('states that AI is unavailable and offers no controls', () => {
    const html = renderToStaticMarkup(<AiAssistantCard aiMode="disabled" />);
    expect(html.match(/Corporate AI is not configured\. AI-assisted test design and failure analysis are currently unavailable\./g)).toHaveLength(1);
    expect(html).toContain('Reported AI mode: disabled');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<input');
  });
});
