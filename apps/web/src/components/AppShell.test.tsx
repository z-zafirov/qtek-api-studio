import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppShell } from './AppShell.js';

const ok = {
  kind: 'ok',
  health: {
    status: 'ok',
    service: 'secure-ai-api-test-studio',
    version: '0.1.0',
    timestamp: '2026-01-01T00:00:00.000Z',
    modes: { ai: 'disabled', dataSource: 'fallback' },
  },
} as const;

describe('AppShell', () => {
  it('shows OK state with FALLBACK and AI disabled', () => {
    const html = renderToStaticMarkup(<AppShell health={ok} />);
    expect(html).toContain('Backend: OK v0.1.0');
    expect(html).toContain('Data source: FALLBACK (synthetic)');
    expect(html).toContain('AI: disabled');
  });
  it('shows the error state', () => {
    const html = renderToStaticMarkup(<AppShell health={{ kind: 'error', message: 'Backend unreachable' }} />);
    expect(html).toContain('Backend: unavailable – Backend unreachable');
  });
  it('shows the loading state', () => {
    expect(renderToStaticMarkup(<AppShell health={{ kind: 'loading' }} />)).toContain('Backend: checking…');
  });
  it('renders the workspace slots and the default AI panel', () => {
    const html = renderToStaticMarkup(<AppShell health={ok} importPanel={<p>IMPORT</p>} explorer={<p>EXPLORER</p>} workspace={<p>WORK</p>} testDesign={<p>DESIGN</p>} />);
    for (const h of ['IMPORT', 'EXPLORER', 'WORK', 'DESIGN', 'Run Summary', 'AI Assistant']) {
      expect(html).toContain(h);
    }
    expect(html).toContain('AI mode loading…');
    expect(html).not.toContain('Not implemented in W0');
  });
  it('renders the runSummary slot instead of the placeholder', () => {
    const html = renderToStaticMarkup(<AppShell health={ok} runSummary={<p>RUNS</p>} />);
    expect(html).toContain('RUNS');
    expect(html).not.toContain('<h2>Run Summary</h2>');
  });
  it('renders the aiPanel slot instead of the default AI section', () => {
    const html = renderToStaticMarkup(<AppShell health={ok} aiPanel={<p>AIPANEL</p>} />);
    expect(html).toContain('AIPANEL');
    expect(html).not.toContain('AI mode loading…');
  });
  it('falls back to empty panels without slots', () => {
    const html = renderToStaticMarkup(<AppShell health={ok} />);
    expect(html).toContain('Collections');
    expect(html).toContain('Request / Response');
    expect(html).toContain('Test Design');
  });
  it('shows the Qtek brand and the theme toggle in the header', () => {
    const html = renderToStaticMarkup(<AppShell health={ok} />);
    const header = html.slice(html.indexOf('<header>'), html.indexOf('</header>'));
    expect(header).toContain('Qtek');
    expect(header).toContain('API Testing Studio');
    for (const colour of ['#9E2896', '#007BC0', '#00A8B0']) expect(header).toContain(colour);
    expect(header).toContain('aria-label="Switch to light theme"');
  });
});
