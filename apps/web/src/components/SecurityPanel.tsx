import type { ReactNode } from 'react';
import type { CredentialRefSummary, EnvironmentSummary } from '@studio/contracts';
import type { HealthState } from '../api/health-client.js';
import { Card } from './ui/Card.js';

export interface SecurityPanelProps {
  environments: readonly EnvironmentSummary[];
  credentials: readonly CredentialRefSummary[];
  health: HealthState | { kind: 'loading' };
  /** The Authentication card; App passes it so this panel stays free of auth state. */
  authSlot?: ReactNode;
}

export function SecurityPanel({ environments, credentials, health, authSlot }: SecurityPanelProps) {
  return (
    <>
      {authSlot}
      <Card title="Environments" icon="security">
        <table className="test-table">
          <thead>
            <tr>
              <th>Label</th>
              <th>Mode</th>
              <th>Verification</th>
              <th>Origin</th>
              <th>Allowed methods</th>
            </tr>
          </thead>
          <tbody>
            {environments.map((e) => (
              <tr key={e.id}>
                <td>{e.status === 'disabled' ? `${e.label} (disabled)` : e.label}</td>
                <td>{e.mode === 'live' ? 'LIVE' : 'OFFLINE'}</td>
                <td>{e.verification}</td>
                <td>{e.origin ?? '—'}</td>
                <td>{e.allowedMethods.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Server-side credentials">
        {credentials.length === 0 ? (
          <p>No server-side credentials configured.</p>
        ) : (
          <ul>
            {credentials.map((c) => (
              <li key={c.id}>{c.label}</li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Modes">
        <p>{health.kind === 'ok' ? `Data source: ${health.health.modes.dataSource}` : 'Backend modes are not available.'}</p>
        <p>In-app AI: none. Claude Code connects through the MCP server (docs/claude-code-mcp.md).</p>
        <p className="muted">Theme preference is the only value stored in the browser.</p>
      </Card>
    </>
  );
}
