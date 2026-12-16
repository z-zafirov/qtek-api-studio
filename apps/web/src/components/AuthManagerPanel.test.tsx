import type { AuthProfileStatus, CredentialProfileSummary, EnvironmentSummary } from '@studio/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AuthManagerPanel, type AuthManagerPanelProps } from './AuthManagerPanel.js';

const noop = (): void => undefined;
const profile: CredentialProfileSummary = { id: 'fallback-token', label: 'Fallback token', kind: 'token-acquisition', scheme: 'bearer', environmentId: 'charge-fallback' };
const environments: EnvironmentSummary[] = [{ id: 'charge-fallback', label: 'Fallback', status: 'enabled', verification: 'synthetic-fallback', mode: 'offline', origin: 'http://127.0.0.1:4010', allowedMethods: ['GET'] }];
const status = (over: Partial<AuthProfileStatus> = {}): AuthProfileStatus => ({
  profileId: 'fallback-token',
  label: 'Fallback token',
  kind: 'token-acquisition',
  scheme: 'bearer',
  environmentId: 'charge-fallback',
  origin: 'http://127.0.0.1:4010',
  verification: 'synthetic-fallback',
  state: 'not-authenticated',
  tokenAvailable: false,
  configErrors: [],
  ...over,
});
const props = (over: Partial<AuthManagerPanelProps> = {}): AuthManagerPanelProps => ({
  profiles: [profile],
  statuses: { 'fallback-token': status() },
  selectedProfileId: 'fallback-token',
  environments,
  pending: undefined,
  onSelectProfile: noop,
  onAuthenticate: noop,
  onDisconnect: noop,
  ...over,
});
const render = (over: Partial<AuthManagerPanelProps> = {}): string => renderToStaticMarkup(<AuthManagerPanel {...props(over)} />);

describe('AuthManagerPanel', () => {
  it('shows type, environment, requirement, state, token availability, expiry', () => {
    const expiresAt = new Date(Date.now() + 10 * 60_000 + 5000).toISOString();
    const html = render({
      now: Date.now(),
      statuses: { 'fallback-token': status({ state: 'authenticated', tokenAvailable: true, expiresAt }) },
      operationSummary: { requiresAuth: 6, optional: 2, public: 10, schemes: ['HTTPBearer', 'HTTPBasic'] },
    });
    expect(html).toContain('security-card');
    expect(html).toContain('token-acquisition');
    expect(html).toContain('bearer');
    expect(html).toContain('Fallback');
    expect(html).toContain('http://127.0.0.1:4010');
    expect(html).toContain('6 operations require HTTPBearer or HTTPBasic; 2 optional; 10 public');
    expect(html).toContain('authenticated');
    expect(html).toContain('available');
    expect(html).toMatch(/in 10m/);
    expect(html).toContain('No profile (anonymous)');
    expect(html).toContain('Fallback token (fallback-token)');
    expect(html).toContain('Credentials are server-side references. The token never reaches this browser.');
  });
  it('Reauthenticate label after authenticated', () => {
    expect(render()).toContain('>Authenticate<');
    expect(render({ statuses: { 'fallback-token': status({ state: 'authenticated', tokenAvailable: true }) } })).toContain('>Reauthenticate<');
    expect(render({ statuses: { 'fallback-token': status({ state: 'expired' }) } })).toContain('>Reauthenticate<');
  });
  it('Disconnect only with token; message says no remote revocation', () => {
    expect(render()).not.toContain('Disconnect<');
    expect(render({ statuses: { 'fallback-token': status({ state: 'authenticated', tokenAvailable: true }) } })).toContain('>Disconnect<');
    expect(render({ lastDisconnect: { profileId: 'fallback-token', remoteRevocation: 'not-performed' } })).toContain(
      'Disconnected locally. The token was discarded by the Studio; no remote revocation was performed.',
    );
  });
  it('config errors listed and Authenticate disabled', () => {
    const html = render({ statuses: { 'fallback-token': status({ state: 'not-configured', configErrors: ['FALLBACK_USER is not set'] }) } });
    expect(html).toContain('FALLBACK_USER is not set');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Authenticate</);
    expect(render({ pending: { profileId: 'fallback-token', action: 'authenticate' } })).toMatch(/<button[^>]*disabled=""[^>]*>Authenticate/);
  });
  it('shows the last error', () => {
    const html = render({ statuses: { 'fallback-token': status({ state: 'error', lastError: { code: 'UPSTREAM_FETCH_FAILED', message: 'upstream refused' } }) } });
    expect(html).toContain('UPSTREAM_FETCH_FAILED');
    expect(html).toContain('upstream refused');
  });
  it('static profile shows ready without token fields', () => {
    const html = render({
      profiles: [{ ...profile, id: 'static', kind: 'static-bearer' }],
      statuses: { static: status({ profileId: 'static', kind: 'static-bearer', state: 'ready' }) },
      selectedProfileId: 'static',
    });
    expect(html).toContain('Ready (server-configured credential)');
    expect(html).not.toContain('Token:');
    expect(html).not.toContain('Authenticate');
  });
  it('no input of type password exists', () => {
    expect(render()).not.toMatch(/type="(password|text)"/);
    expect(render({ selectedProfileId: '' })).not.toContain('type="password"');
  });
});
