import { useState, type ReactNode } from 'react';
import type { HealthState } from '../api/health-client.js';
import type { StudioView } from '../state/studio-state.js';
import { ThemeToggle } from './ThemeToggle.js';
import { Icon } from './ui/Icon.js';

export const VIEWS: readonly { view: StudioView; label: string }[] = [
  { view: 'overview', label: 'Overview' },
  { view: 'collections', label: 'Collections' },
  { view: 'client', label: 'API Client' },
  { view: 'designer', label: 'Test Designer' },
  { view: 'runner', label: 'Test Runner' },
  { view: 'reports', label: 'Reports' },
  { view: 'export', label: 'Playwright Export' },
  { view: 'security', label: 'Security & Settings' },
];

export interface ShellContext {
  specLabel?: string;
  environmentLabel?: string;
  environmentMode?: 'live' | 'offline';
}

export interface AppShellProps {
  health: HealthState | { kind: 'loading' };
  view: StudioView;
  onNavigate: (view: StudioView) => void;
  context?: ShellContext;
  explorer?: ReactNode;
  children?: ReactNode;
}

function BrandLogo() {
  return (
    <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28">
      <rect width="13" height="13" fill="#9E2896" />
      <rect x="15" width="13" height="13" fill="#007BC0" />
      <rect y="15" width="13" height="13" fill="#007BC0" />
      <rect x="15" y="15" width="13" height="13" fill="#00A8B0" />
    </svg>
  );
}

function Chip({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className === undefined ? 'chip' : `chip ${className}`} title={text}>
      {text}
    </span>
  );
}

export function AppShell({ health, view, onNavigate, context, explorer, children }: AppShellProps) {
  // One state for every view, kept in memory only (theme is the only value stored in the browser).
  const [navCollapsed, setNavCollapsed] = useState(false);
  const backend =
    health.kind === 'ok'
      ? `Backend: OK v${health.health.version}`
      : health.kind === 'error'
        ? `Backend: unavailable – ${health.message}`
        : 'Backend: checking…';
  const environment =
    context?.environmentLabel === undefined
      ? undefined
      : `Environment: ${context.environmentLabel} · ${context.environmentMode === 'live' ? 'LIVE' : 'OFFLINE'}`;
  return (
    <div className="app">
      <header>
        <div className="brand">
          <BrandLogo />
          <h1>Qtek API Testing Studio</h1>
        </div>
        <div className="status-chips">
          <Chip text={backend} />
          {health.kind === 'ok' && <Chip text={health.health.modes.dataSource === 'fallback' ? 'Data source: FALLBACK (synthetic)' : 'Data source: live'} />}
          {context?.specLabel !== undefined && <Chip text={`Spec: ${context.specLabel}`} />}
          {environment !== undefined && <Chip text={environment} {...(context?.environmentMode === 'live' ? { className: 'live' } : {})} />}
          <ThemeToggle />
        </div>
      </header>
      <div className="brand-strip" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className={`app-body${explorer === undefined ? '' : ' with-explorer'}${navCollapsed ? ' nav-collapsed' : ''}`}>
        <nav className="sidebar" aria-label="Workspace">
          <p className="sidebar-title">WORKSPACE</p>
          <ul>
            {VIEWS.map((item) => (
              <li key={item.view}>
                <button
                  type="button"
                  className={`nav-${item.view}`}
                  title={item.label}
                  {...(item.view === view ? { 'aria-current': 'page' as const } : {})}
                  onClick={() => onNavigate(item.view)}
                >
                  <Icon name={item.view} size={18} />
                  <span className="nav-label">{item.label}</span>
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="sidebar-toggle"
            aria-expanded={!navCollapsed}
            title={navCollapsed ? 'Expand menu' : 'Collapse menu'}
            onClick={() => setNavCollapsed((c) => !c)}
          >
            <Icon name="chevron" size={18} />
            <span className="nav-label">{navCollapsed ? 'Expand menu' : 'Collapse menu'}</span>
          </button>
        </nav>
        {explorer !== undefined && <aside className="explorer-column">{explorer}</aside>}
        <main className="view" id="main">
          {children}
        </main>
      </div>
    </div>
  );
}
