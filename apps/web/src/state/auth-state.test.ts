import type { AuthProfileStatus, CredentialProfileSummary, OperationAuthCheck, OperationAuthResponse } from '@studio/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { authReducer, initialAuthState, operationAuthById, operationAuthKey, type AuthState } from './auth-state.js';

const profile: CredentialProfileSummary = { id: 'fallback-token', label: 'Fallback token', kind: 'token-acquisition', scheme: 'bearer', environmentId: 'charge-fallback' };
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
const check: OperationAuthCheck = {
  operationId: 'listSessions',
  method: 'GET',
  path: '/s',
  requiresAuth: true,
  authOptional: false,
  stateChanging: false,
  schemes: ['bearer'],
  credentialRef: null,
  authIntent: 'none',
  hasProfile: false,
  authenticated: false,
  authorized: true,
  needsConfirmation: false,
  blocked: [],
};
const response: OperationAuthResponse = { collectionId: 'c', environmentId: 'e', credentialRef: null, operations: [check] };

describe('authReducer', () => {
  it('profiles loaded selects none by default', () => {
    const next = authReducer(initialAuthState, { type: 'auth-profiles-loaded', profiles: [profile], statuses: [status()] });
    expect(next.selectedProfileId).toBe('');
    expect(next.profiles).toEqual([profile]);
    expect(next.statuses['fallback-token']?.state).toBe('not-authenticated');
  });
  it('keeps a still-existing selection when profiles reload', () => {
    const selected = authReducer(initialAuthState, { type: 'auth-profile-selected', profileId: 'fallback-token' });
    const next = authReducer(selected, { type: 'auth-profiles-loaded', profiles: [profile], statuses: [status()] });
    expect(next.selectedProfileId).toBe('fallback-token');
    expect(authReducer(selected, { type: 'auth-profiles-loaded', profiles: [], statuses: [] }).selectedProfileId).toBe('');
  });
  it('status update replaces only that profile and clears pending', () => {
    const other = status({ profileId: 'other', state: 'ready' });
    let s = authReducer(initialAuthState, { type: 'auth-profiles-loaded', profiles: [profile], statuses: [status(), other] });
    s = authReducer(s, { type: 'auth-action-started', profileId: 'fallback-token', action: 'authenticate' });
    expect(s.pending).toEqual({ profileId: 'fallback-token', action: 'authenticate' });
    s = authReducer(s, { type: 'auth-status-updated', status: status({ state: 'authenticated', tokenAvailable: true }) });
    expect(s.statuses['fallback-token']?.state).toBe('authenticated');
    expect(s.statuses.other).toEqual(other);
    expect(s.pending).toBeUndefined();
    expect(s.lastDisconnect).toBeUndefined();
  });
  it('records a local disconnect and a failed action', () => {
    let s = authReducer(initialAuthState, { type: 'auth-status-updated', status: status(), remoteRevocation: 'not-performed' });
    expect(s.lastDisconnect).toEqual({ profileId: 'fallback-token', remoteRevocation: 'not-performed' });
    s = authReducer(s, { type: 'auth-action-started', profileId: 'fallback-token', action: 'authenticate' });
    expect(s.lastDisconnect).toBeUndefined();
    s = authReducer(s, { type: 'auth-action-failed', error: { code: 'UPSTREAM_FETCH_FAILED', message: 'x' } });
    expect(s.pending).toBeUndefined();
    expect(s.error?.code).toBe('UPSTREAM_FETCH_FAILED');
  });
  it('stale operation-auth token is dropped', () => {
    let s = authReducer(initialAuthState, { type: 'operation-auth-started', token: 2 });
    const stale = authReducer(s, { type: 'operation-auth-loaded', token: 1, key: 'k', response });
    expect(stale).toBe(s);
    expect(authReducer(s, { type: 'operation-auth-failed', token: 1, error: { code: 'X', message: 'm' } })).toBe(s);
    s = authReducer(s, { type: 'operation-auth-loaded', token: 2, key: 'k', response });
    expect(s.operationAuth).toEqual({ kind: 'ok', key: 'k', response });
    expect(operationAuthById(s).get('listSessions')).toEqual(check);
  });
  it('operationAuthById is empty unless loaded', () => {
    expect(operationAuthById(initialAuthState).size).toBe(0);
    expect(operationAuthKey('c', 'e', '')).not.toBe(operationAuthKey('c', 'e', 'p'));
  });
  it('AuthState type has no secret-bearing key', () => {
    type Keys = keyof AuthState;
    type Secret = Extract<Keys, 'token' | 'password' | 'username' | 'secret' | 'accessToken' | 'authorization'>;
    expectTypeOf<Secret>().toEqualTypeOf<never>();
    expect(Object.keys(initialAuthState).some((k) => /token|password|username|secret/i.test(k))).toBe(false);
  });
});
