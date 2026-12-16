import type { AuthProfileStatus, CredentialProfileSummary, EnvironmentSummary } from '@studio/contracts';
import type { ClientError } from '../api/studio-client.js';
import { Card } from './ui/Card.js';
import { StatusBadge, type BadgeTone } from './ui/StatusBadge.js';

export interface OperationAuthSummary {
  requiresAuth: number;
  optional: number;
  public: number;
  schemes: string[];
}

export interface AuthManagerPanelProps {
  profiles: readonly CredentialProfileSummary[];
  statuses: Readonly<Record<string, AuthProfileStatus>>;
  selectedProfileId: string;
  environments: readonly EnvironmentSummary[];
  operationSummary?: OperationAuthSummary;
  pending: { profileId: string; action: 'authenticate' | 'disconnect' } | undefined;
  error?: ClientError;
  lastDisconnect?: { profileId: string; remoteRevocation: 'not-performed' };
  /** The clock for the expiry countdown; App passes `Date.now()` so render stays pure. */
  now?: number;
  onSelectProfile: (profileId: string) => void;
  onAuthenticate: (profileId: string) => void;
  onDisconnect: (profileId: string) => void;
}

const STATE_TONE: Record<AuthProfileStatus['state'], BadgeTone> = {
  'not-configured': 'warn',
  ready: 'pass',
  'not-authenticated': 'neutral',
  authenticating: 'warn',
  authenticated: 'pass',
  expired: 'warn',
  error: 'fail',
};

function requirementText(s: OperationAuthSummary): string {
  const needs = s.schemes.length === 0 ? 'authentication' : s.schemes.join(' or ');
  return `${s.requiresAuth} operations require ${needs}; ${s.optional} optional; ${s.public} public`;
}

function expiryText(expiresAt: string, now: number): string {
  const ms = Date.parse(expiresAt) - now;
  return `${new Date(expiresAt).toLocaleString()} (${ms <= 0 ? 'expired' : `in ${Math.floor(ms / 60_000)}m`})`;
}

export function AuthManagerPanel(props: AuthManagerPanelProps) {
  const profile = props.profiles.find((p) => p.id === props.selectedProfileId);
  const status = profile === undefined ? undefined : props.statuses[profile.id];
  const environment = status === undefined ? undefined : props.environments.find((e) => e.id === status.environmentId);
  const isStatic = status !== undefined && status.kind !== 'token-acquisition';
  const busy = props.pending !== undefined;
  const reauth = status?.state === 'authenticated' || status?.state === 'expired';
  const disconnected = props.lastDisconnect !== undefined && props.lastDisconnect.profileId === props.selectedProfileId;
  return (
    <Card title="Authentication" icon="shield" className="security-card">
      <div className="field">
        <label htmlFor="auth-profile">Profile</label>
        <select id="auth-profile" value={props.selectedProfileId} onChange={(e) => props.onSelectProfile(e.target.value)}>
          <option value="">No profile (anonymous)</option>
          {props.profiles.map((p) => (
            <option key={p.id} value={p.id}>{`${p.label} (${p.id})`}</option>
          ))}
        </select>
      </div>
      {profile === undefined || status === undefined ? (
        <p className="muted">No profile selected: requests are sent without a credential.</p>
      ) : (
        <dl className="facts">
          <dt>Auth type</dt>
          <dd>{`${status.kind} · ${status.scheme}`}</dd>
          <dt>Environment</dt>
          <dd>{environment?.label ?? status.environmentId}</dd>
          <dt>Origin</dt>
          <dd>{status.origin ?? 'not configured'}</dd>
          {props.operationSummary !== undefined && (
            <>
              <dt>Documented requirement</dt>
              <dd>{requirementText(props.operationSummary)}</dd>
            </>
          )}
          <dt>State</dt>
          <dd>
            <StatusBadge tone={STATE_TONE[status.state]}>{status.state}</StatusBadge>
          </dd>
          {isStatic ? (
            <>
              <dt>Credential</dt>
              <dd>Ready (server-configured credential)</dd>
            </>
          ) : (
            <>
              <dt>Token</dt>
              <dd>{status.tokenAvailable ? 'available' : 'not available'}</dd>
              {status.expiresAt !== undefined && (
                <>
                  <dt>Expires</dt>
                  <dd>{expiryText(status.expiresAt, props.now ?? 0)}</dd>
                </>
              )}
            </>
          )}
          {status.configErrors.length > 0 && (
            <>
              <dt>Configuration errors</dt>
              <dd>
                <ul>
                  {status.configErrors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </dd>
            </>
          )}
          {status.lastError !== undefined && (
            <>
              <dt>Last error</dt>
              <dd>{`${status.lastError.code}: ${status.lastError.message}`}</dd>
            </>
          )}
        </dl>
      )}
      {props.error !== undefined && (
        <p className="error" role="alert">
          <strong>{props.error.code}</strong>: {props.error.message}
        </p>
      )}
      {status !== undefined && !isStatic && (
        <div className="actions">
          <button type="button" disabled={status.configErrors.length > 0 || busy} onClick={() => props.onAuthenticate(status.profileId)}>
            {reauth ? 'Reauthenticate' : 'Authenticate'}
          </button>
          {status.tokenAvailable && (
            <button type="button" disabled={busy} onClick={() => props.onDisconnect(status.profileId)}>
              Disconnect
            </button>
          )}
        </div>
      )}
      {disconnected && <p className="muted">Disconnected locally. The token was discarded by the Studio; no remote revocation was performed.</p>}
      <p className="muted">Credentials are server-side references. The token never reaches this browser.</p>
    </Card>
  );
}
