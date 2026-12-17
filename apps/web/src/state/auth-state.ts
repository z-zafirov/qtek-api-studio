import type { AuthProfileStatus, CredentialProfileSummary, OperationAuthCheck, OperationAuthResponse } from '@studio/contracts';
import type { ClientError } from '../api/studio-client.js';

type PendingAction = { profileId: string; action: 'authenticate' | 'disconnect' };

/** Holds profile ids, states and flags only: the token, username and password never reach the browser. */
export interface AuthState {
  profiles: CredentialProfileSummary[];
  /** By profile id. */
  statuses: Record<string, AuthProfileStatus>;
  /** '' means no profile (anonymous). */
  selectedProfileId: string;
  pending: PendingAction | undefined;
  error?: ClientError;
  lastDisconnect?: { profileId: string; remoteRevocation: 'not-performed' };
  operationAuth:
    | { kind: 'idle' }
    | { kind: 'loading'; token: number }
    | { kind: 'ok'; key: string; response: OperationAuthResponse }
    | { kind: 'error'; error: ClientError };
}

export type AuthAction =
  | { type: 'auth-profiles-loaded'; profiles: CredentialProfileSummary[]; statuses: AuthProfileStatus[] }
  | { type: 'auth-profile-selected'; profileId: string }
  | { type: 'auth-action-started'; profileId: string; action: 'authenticate' | 'disconnect' }
  | { type: 'auth-status-updated'; status: AuthProfileStatus; remoteRevocation?: 'not-performed' }
  | { type: 'auth-action-failed'; error: ClientError }
  | { type: 'operation-auth-started'; token: number }
  | { type: 'operation-auth-loaded'; token: number; key: string; response: OperationAuthResponse }
  | { type: 'operation-auth-failed'; token: number; error: ClientError };

export const initialAuthState: AuthState = {
  profiles: [],
  statuses: {},
  selectedProfileId: '',
  pending: undefined,
  operationAuth: { kind: 'idle' },
};

export const operationAuthKey = (collectionId: string, environmentId: string, profileId: string): string => `${collectionId}|${environmentId}|${profileId}`;

export function operationAuthById(state: AuthState): ReadonlyMap<string, OperationAuthCheck> {
  return state.operationAuth.kind === 'ok' ? new Map(state.operationAuth.response.operations.map((o) => [o.operationId, o])) : new Map();
}

export function authReducer(state: AuthState, action: AuthAction): AuthState {
  switch (action.type) {
    case 'auth-profiles-loaded':
      return {
        ...state,
        profiles: action.profiles,
        statuses: Object.fromEntries(action.statuses.map((s) => [s.profileId, s])),
        selectedProfileId: action.profiles.some((p) => p.id === state.selectedProfileId) ? state.selectedProfileId : '',
      };
    case 'auth-profile-selected': {
      const next = { ...state, selectedProfileId: action.profileId };
      delete next.error;
      return next;
    }
    case 'auth-action-started': {
      const next: AuthState = { ...state, pending: { profileId: action.profileId, action: action.action } };
      delete next.error;
      delete next.lastDisconnect;
      return next;
    }
    case 'auth-status-updated': {
      const next: AuthState = { ...state, pending: undefined, statuses: { ...state.statuses, [action.status.profileId]: action.status } };
      delete next.error;
      if (action.remoteRevocation === undefined) delete next.lastDisconnect;
      else next.lastDisconnect = { profileId: action.status.profileId, remoteRevocation: action.remoteRevocation };
      return next;
    }
    case 'auth-action-failed':
      return { ...state, pending: undefined, error: action.error };
    case 'operation-auth-started':
      return { ...state, operationAuth: { kind: 'loading', token: action.token } };
    case 'operation-auth-loaded':
      return state.operationAuth.kind === 'loading' && state.operationAuth.token === action.token
        ? { ...state, operationAuth: { kind: 'ok', key: action.key, response: action.response } }
        : state;
    case 'operation-auth-failed':
      return state.operationAuth.kind === 'loading' && state.operationAuth.token === action.token
        ? { ...state, operationAuth: { kind: 'error', error: action.error } }
        : state;
  }
}
