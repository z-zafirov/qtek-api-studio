import type { HealthState } from '../api/health-client.js';

const PANELS = ['Collections', 'Request / Response', 'Test Design', 'Run Summary', 'AI Assistant'] as const;

export function AppShell({ health }: { health: HealthState | { kind: 'loading' } }) {
  const backend =
    health.kind === 'ok'
      ? `Backend: OK v${health.health.version}`
      : health.kind === 'error'
        ? `Backend: unavailable – ${health.message}`
        : 'Backend: checking…';
  return (
    <div className="shell">
      <header>
        <h1>Secure AI API Test Studio</h1>
        <div className="badges">
          <span className="badge">{backend}</span>
          {health.kind === 'ok' && (
            <>
              <span className="badge">
                {health.health.modes.dataSource === 'fallback' ? 'Data source: FALLBACK (synthetic)' : 'Data source: live'}
              </span>
              <span className="badge">AI: {health.health.modes.ai}</span>
            </>
          )}
        </div>
      </header>
      <main className="panels">
        {PANELS.map((title) => (
          <section key={title} className="panel">
            <h2>{title}</h2>
            <p>Not implemented in W0</p>
          </section>
        ))}
      </main>
    </div>
  );
}
