import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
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
    modes: { dataSource: 'fallback' },
  },
} as const;

describe('AppShell', () => {
  it('shows OK state with FALLBACK and no AI chip', () => {
    const html = shell({ health: ok });
    expect(html).toContain('Backend: OK v0.1.0');
    expect(html).toContain('Data source: FALLBACK (synthetic)');
    expect(html).not.toContain('AI:');
  });
  it('shows the error state', () => {
    const html = shell({ health: { kind: 'error', message: 'Backend unreachable' } });
    expect(html).toContain('Backend: unavailable – Backend unreachable');
  });
  it('shows the loading state', () => {
    expect(shell()).toContain('Backend: checking…');
  });
  it('lists the eight workspace views and no AI Assistant entry', () => {
    const html = shell({ health: ok });
    const nav = html.slice(html.indexOf('aria-label="Workspace"'), html.indexOf('</nav>'));
    for (const label of ['Overview', 'Collections', 'API Client', 'Test Designer', 'Test Runner', 'Reports', 'Playwright Export', 'Security &amp; Settings']) {
      expect(nav).toContain(`>${label}</span>`);
    }
    expect(nav.match(/<li><button/g)).toHaveLength(8);
    expect(nav).not.toContain('AI Assistant');
    expect(nav).not.toContain('role="separator"');
  });
  it('has one menu collapse toggle, expanded by default', () => {
    const html = shell({ health: ok });
    const nav = html.slice(html.indexOf('aria-label="Workspace"'), html.indexOf('</nav>'));
    expect(nav.match(/class="sidebar-toggle"/g)).toHaveLength(1);
    expect(nav).toContain('aria-expanded="true"');
    expect(nav).toContain('>Collapse menu</span>');
    expect(html).not.toContain('nav-collapsed');
  });
  it('marks exactly the active view as the current page', () => {
    const html = shell({ view: 'reports' });
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/class="nav-reports"[^>]*aria-current="page"/);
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
