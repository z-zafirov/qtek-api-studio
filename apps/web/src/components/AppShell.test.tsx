import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AiPanel, type AiPanelProps } from './AiPanel.js';
import { AppShell, type AppShellProps } from './AppShell.js';

const shell = (over: Partial<AppShellProps> = {}): string =>
  renderToStaticMarkup(<AppShell health={{ kind: 'loading' }} view="overview" onNavigate={() => undefined} {...over} />);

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

const aiProps: Omit<AiPanelProps, 'status'> = {
  failedResults: [],
  preview: { kind: 'idle' },
  assist: { kind: 'idle' },
  contextFrom: 'preview',
  acceptedIds: [],
  canRequest: true,
  onPreview: () => undefined,
  onAssist: () => undefined,
  onAccept: () => undefined,
};

describe('AppShell', () => {
  it('shows OK state with FALLBACK and AI disabled', () => {
    const html = shell({ health: ok });
    expect(html).toContain('Backend: OK v0.1.0');
    expect(html).toContain('Data source: FALLBACK (synthetic)');
    expect(html).toContain('AI: disabled');
  });
  it('shows the error state', () => {
    const html = shell({ health: { kind: 'error', message: 'Backend unreachable' } });
    expect(html).toContain('Backend: unavailable – Backend unreachable');
  });
  it('shows the loading state', () => {
    expect(shell()).toContain('Backend: checking…');
  });
  it('lists the nine workspace views, with a divider before AI Assistant', () => {
    const html = shell({ health: ok });
    const nav = html.slice(html.indexOf('aria-label="Workspace"'), html.indexOf('</nav>'));
    for (const label of ['Overview', 'Collections', 'API Client', 'Test Designer', 'Test Runner', 'Reports', 'Playwright Export', 'AI Assistant', 'Security &amp; Settings']) {
      expect(nav).toContain(`>${label}</span>`);
    }
    expect(nav.indexOf('role="separator"')).toBeGreaterThan(nav.indexOf('>Playwright Export<'));
    expect(nav.indexOf('role="separator"')).toBeLessThan(nav.indexOf('>AI Assistant<'));
    expect(html).not.toContain('Not implemented in W0');
  });
  it('marks exactly the active view as the current page', () => {
    const html = shell({ view: 'reports' });
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/class="nav-reports"[^>]*aria-current="page"/);
  });
  it('renders the AI view content, with its loading state and no placeholder', () => {
    const html = shell({ health: ok, view: 'ai', children: <AiPanel {...aiProps} status={{ kind: 'loading' }} /> });
    expect(html).toContain('AI Assistant');
    expect(html).toContain('AI mode loading…');
    expect(html).not.toContain('Not implemented in W0');
  });
  it('renders the given AI content instead of any default AI section', () => {
    const html = shell({ health: ok, view: 'ai', children: <p>AIPANEL</p> });
    expect(html).toContain('AIPANEL');
    expect(html).not.toContain('AI mode loading…');
  });
  it('renders children in main and the explorer only when given', () => {
    const html = shell({ children: <p>CHILD</p> });
    expect(html.slice(html.indexOf('<main'), html.indexOf('</main>'))).toContain('CHILD');
    expect(html).not.toContain('explorer-column');
    expect(shell({ explorer: <p>EXPLORER</p> })).toContain('<aside class="explorer-column"><p>EXPLORER</p></aside>');
  });
  it('shows spec and environment chips only with context', () => {
    expect(shell()).not.toContain('Spec:');
    const html = shell({ context: { specLabel: 'Charge v1', environmentLabel: 'Fallback', environmentMode: 'offline' } });
    expect(html).toContain('Spec: Charge v1');
    expect(html).toContain('Environment: Fallback · OFFLINE');
    expect(shell({ context: { environmentLabel: 'Demo', environmentMode: 'live' } })).toContain('Environment: Demo · LIVE');
  });
  it('shows the Qtek brand and the theme toggle in the header', () => {
    const html = shell({ health: ok });
    const header = html.slice(html.indexOf('<header>'), html.indexOf('</header>'));
    expect(header).toContain('Qtek');
    expect(header).toContain('Qtek API Testing Studio');
    for (const colour of ['#9E2896', '#007BC0', '#00A8B0']) expect(header).toContain(colour);
    expect(header).toContain('aria-label="Switch to light theme"');
  });
});
