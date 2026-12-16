import type { ApiOperation, CredentialRefSummary, EnvironmentSummary } from '@studio/contracts';

export interface EnvironmentStatusProps {
  environment?: EnvironmentSummary;
  operation?: ApiOperation;
  credentials: CredentialRefSummary[];
}

export function EnvironmentStatus({ environment, operation, credentials }: EnvironmentStatusProps) {
  const schemes = [...new Set((operation?.security ?? []).flatMap((r) => r.schemes.map((s) => s.name)))];
  return (
    <div className="environment-status">
      {environment === undefined ? (
        <span className="badge">No environment selected</span>
      ) : (
        <span className={environment.mode === 'offline' ? 'badge offline' : 'badge live'}>
          {environment.label}: {environment.mode === 'offline' ? 'OFFLINE (synthetic FALLBACK)' : 'LIVE'}
        </span>
      )}
      {operation?.requiresAuth === true && (
        <p className="auth-notice">
          Authentication required: {schemes.join(', ')}.{' '}
          {credentials.length === 0 ? 'No server-side credential is configured.' : 'Choose a server-side credential reference.'}
        </p>
      )}
    </div>
  );
}
