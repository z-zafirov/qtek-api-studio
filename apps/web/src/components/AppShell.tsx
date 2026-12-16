import type { ReactNode } from 'react';
import type { HealthState } from '../api/health-client.js';
import { ThemeToggle } from './ThemeToggle.js';

const FUTURE_PANELS = ['AI Assistant'] as const;

export interface AppShellProps {
  health: HealthState | { kind: 'loading' };
  importPanel?: ReactNode;
  explorer?: ReactNode;
  workspace?: ReactNode;
  testDesign?: ReactNode;
  runSummary?: ReactNode;
  exportPanel?: ReactNode;
}

export function AppShell({ health, importPanel, explorer, workspace, testDesign, runSummary, exportPanel }: AppShellProps) {
  const backend =
    health.kind === 'ok'
      ? `Backend: OK v${health.health.version}`
      : health.kind === 'error'
        ? `Backend: unavailable – ${health.message}`
        : 'Backend: checking…';
  return (
    <div className="shell">
      <header>
        <h1 className="brand">
          <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28">
            <rect width="13" height="13" fill="#9E2896" />
            <rect x="15" width="13" height="13" fill="#007BC0" />
            <rect y="15" width="13" height="13" fill="#007BC0" />
            <rect x="15" y="15" width="13" height="13" fill="#00A8B0" />
          </svg>
          <span>Qtek</span> <span className="brand-product">API Testing Studio</span>
        </h1>
        <div className="badges">
          <span className="badge">{backend}</span>
          {health.kind === 'ok' && (
            <>
              <span className="badge">
                {health.health.modes.dataSource === 'fallback' ? 'Data source: FALLBACK (synthetic)' : 'Data source: live'}
              </span>
              <span className="badge ai">AI: {health.health.modes.ai}</span>
            </>
          )}
          <ThemeToggle />
        </div>
      </header>
      {importPanel}
      <main className="layout">
        {explorer ?? (
          <section className="panel explorer">
            <h2>Collections</h2>
          </section>
        )}
        <div className="workspace">
          {workspace ?? (
            <section className="panel">
              <h2>Request / Response</h2>
            </section>
          )}
        </div>
      </main>
      <div className="panels">
        {testDesign ?? (
          <section className="panel">
            <h2>Test Design</h2>
          </section>
        )}
        {runSummary ?? (
          <section className="panel">
            <h2>Run Summary</h2>
          </section>
        )}
        {exportPanel}
        {FUTURE_PANELS.map((title) => (
          <section key={title} className="panel">
            <h2>{title}</h2>
            <p>Not implemented in W0</p>
          </section>
        ))}
      </div>
    </div>
  );
}
