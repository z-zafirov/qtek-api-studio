import type { ApiOperation, CredentialRefSummary, EnvironmentSummary } from '@studio/contracts';

export interface EnvironmentStatusProps {
  environment?: EnvironmentSummary;
  operation?: ApiOperation;
  credentials: CredentialRefSummary[];
}

export function authNotice(operation: ApiOperation, credentials: readonly CredentialRefSummary[]): string {
  const schemes = [...new Set(operation.security.flatMap((r) => r.schemes.map((s) => s.name)))];
  const next = credentials.length === 0 ? 'No server-side credential is configured.' : 'Choose a server-side credential reference.';
  return `Authentication required: ${schemes.join(', ')}. ${next}`;
}

export function EnvironmentStatus({ environment, operation, credentials }: EnvironmentStatusProps) {
  return (
    <div className="environment-status">
      {environment === undefined ? (
        <span className="badge">No environment selected</span>
      ) : (
        <span className={environment.mode === 'offline' ? 'badge offline' : 'badge live'}>
          {environment.label}: {environment.mode === 'offline' ? 'OFFLINE (synthetic FALLBACK)' : 'LIVE'}
        </span>
      )}
      {operation?.requiresAuth === true && <p className="auth-notice">{authNotice(operation, credentials)}</p>}
    </div>
  );
}
