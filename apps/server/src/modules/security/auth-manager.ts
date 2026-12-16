import type {
  ApiCollection,
  ApiIdentity,
  AuthProfileStatus,
  AuthSchemeKind,
  AuthenticateRequest,
  BlockReason,
  CredentialProfileSummary,
  DisconnectResponse,
  HttpMethod,
  TargetConfig,
} from '@studio/contracts';
import { randomBytes } from 'node:crypto';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import { readSecret, type AuthConfig, type CredentialProfileConfig } from './auth-config.js';
import type { OutboundOptions } from './outbound-http.js';
import { acquireToken } from './token-acquisition.js';

/** A token is treated as expired this long before its documented expiry. */
export const EXPIRY_SKEW_MS = 30_000;

export type ResolveResult =
  | { ok: true; scheme: AuthSchemeKind; headerValue: string; secrets: string[] }
  | { ok: false; reason: BlockReason; message: string };

export interface AuthManager {
  profiles(): CredentialProfileSummary[];
  status(profileId?: string): AuthProfileStatus[];
  /** Also reauth: replaces the stored token. */
  authenticate(req: AuthenticateRequest): Promise<AuthProfileStatus>;
  disconnect(profileId: string): DisconnectResponse;
  resolve(ref: string, binding: { environmentId: string; origin: string; scheme: AuthSchemeKind }): ResolveResult;
  isTokenOperation(environmentId: string, api: ApiIdentity, method: HttpMethod, path: string): boolean;
  /** Response field names that carry a token, for key redaction. */
  tokenFieldNames(): string[];
  /** All live token values, for value redaction. */
  secretValues(): string[];
}

export interface AuthManagerDeps {
  config: AuthConfig;
  registry: readonly TargetConfig[];
  collections: Pick<CollectionStore, 'get'>;
  outbound: OutboundOptions;
  env: NodeJS.ProcessEnv;
  now?: () => number;
}

interface StoredToken {
  token: string;
  acquiredAt: number;
  expiresAt: number;
}

const SYNTHETIC_BEARER = `qtek-synthetic-invalid-${randomBytes(8).toString('hex')}`;

/** A deliberately wrong credential for negative tests. Never a real secret. */
export function syntheticInvalid(scheme: AuthSchemeKind): string {
  return scheme === 'bearer'
    ? SYNTHETIC_BEARER
    : `Basic ${Buffer.from('qtek-synthetic-invalid:invalid').toString('base64')}`;
}

const schemeOf = (p: CredentialProfileConfig): AuthSchemeKind => (p.kind === 'basic' ? 'basic' : 'bearer');
const tokenKey = (environmentId: string, origin: string, profileId: string): string =>
  `${environmentId}|${origin}|${profileId}|bearer`;

export function createAuthManager(deps: AuthManagerDeps): AuthManager {
  const { config, registry, collections, outbound, env } = deps;
  const now = deps.now ?? Date.now;
  const tokens = new Map<string, StoredToken>();
  const expired = new Set<string>();
  const lastErrors = new Map<string, NonNullable<AuthProfileStatus['lastError']>>();
  const inFlight = new Map<string, Promise<AuthProfileStatus>>();
  /** Bumped by disconnect so an acquisition that finishes afterwards cannot store its token. */
  const generations = new Map<string, number>();
  const generationOf = (id: string): number => generations.get(id) ?? 0;

  const findProfile = (id: string): CredentialProfileConfig | undefined => config.profiles.find((p) => p.id === id);
  const envOf = (p: CredentialProfileConfig): TargetConfig | undefined => registry.find((t) => t.id === p.environmentId);
  const keyOf = (p: CredentialProfileConfig): string | undefined => {
    const origin = envOf(p)?.origin;
    return origin === undefined ? undefined : tokenKey(p.environmentId, origin, p.id);
  };

  /** Drops tokens past their skewed expiry and remembers that the profile expired. */
  function sweep(profileId: string): void {
    for (const [key, t] of tokens) {
      if (key.split('|')[2] === profileId && now() >= t.expiresAt - EXPIRY_SKEW_MS) {
        tokens.delete(key);
        expired.add(profileId);
      }
    }
  }

  const liveToken = (p: CredentialProfileConfig): StoredToken | undefined => {
    sweep(p.id);
    const key = keyOf(p);
    return key === undefined ? undefined : tokens.get(key);
  };

  function statusOf(p: CredentialProfileConfig): AuthProfileStatus {
    const target = envOf(p);
    const errors = config.configErrors[p.id] ?? [];
    const stored = p.kind === 'token-acquisition' ? liveToken(p) : undefined;
    const err = lastErrors.get(p.id);
    let state: AuthProfileStatus['state'];
    if (errors.length > 0) state = 'not-configured';
    else if (p.kind !== 'token-acquisition') state = 'ready';
    else if (inFlight.has(p.id)) state = 'authenticating';
    else if (stored !== undefined) state = 'authenticated';
    else if (expired.has(p.id)) state = 'expired';
    else if (err !== undefined) state = 'error';
    else state = 'not-authenticated';
    return {
      profileId: p.id,
      label: p.label,
      kind: p.kind,
      scheme: schemeOf(p),
      environmentId: p.environmentId,
      origin: target?.origin ?? null,
      verification: target?.verification ?? null,
      state,
      tokenAvailable: stored !== undefined,
      ...(stored === undefined ? {} : { acquiredAt: new Date(stored.acquiredAt).toISOString(), expiresAt: new Date(stored.expiresAt).toISOString() }),
      configErrors: [...errors],
      ...(err === undefined || state === 'authenticated' ? {} : { lastError: { ...err } }),
    };
  }

  function requireProfile(id: string): CredentialProfileConfig {
    const p = findProfile(id);
    if (p === undefined) throw new AppError(404, 'NOT_FOUND', 'Unknown credential profile');
    return p;
  }

  function requireCollection(collectionId: string | undefined): ApiCollection {
    if (collectionId === undefined) throw new AppError(400, 'VALIDATION_FAILED', 'A collection is required to authenticate this profile');
    const collection = collections.get(collectionId);
    if (collection === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection not found');
    return collection;
  }

  /**
   * Throws the attempt's own error when it fails. A failed reauth keeps a still-live earlier token;
   * only a successful attempt replaces it.
   */
  async function acquire(p: Extract<CredentialProfileConfig, { kind: 'token-acquisition' }>, collection: ApiCollection): Promise<void> {
    const environment = envOf(p);
    const username = readSecret(env, p.usernameEnv);
    const password = readSecret(env, p.passwordEnv);
    if (environment === undefined || (config.configErrors[p.id] ?? []).length > 0 || username === undefined || password === undefined) {
      throw new AppError(422, 'CREDENTIAL_UNAVAILABLE', 'The credential profile is not configured');
    }
    const key = keyOf(p);
    const generation = generationOf(p.id);
    const result = await acquireToken({ profile: p, collection, environment, username, password, registry, outbound, now });
    const disconnected = generationOf(p.id) !== generation;
    if (!result.ok) {
      if (!disconnected) lastErrors.set(p.id, { code: result.error.code, message: result.error.message });
      throw result.error;
    }
    if (disconnected) return;
    if (key !== undefined) tokens.set(key, { token: result.token, acquiredAt: result.acquiredAt, expiresAt: result.expiresAt });
    expired.delete(p.id);
    lastErrors.delete(p.id);
  }

  return {
    profiles: () =>
      config.profiles.map((p) => ({
        id: p.id,
        label: p.label,
        kind: p.kind,
        scheme: schemeOf(p),
        environmentId: p.environmentId,
        ...(p.kind === 'token-acquisition' ? { api: { ...p.api } } : {}),
      })),

    status: (profileId) => (profileId === undefined ? config.profiles : config.profiles.filter((p) => p.id === profileId)).map(statusOf),

    authenticate(req) {
      try {
        const p = requireProfile(req.profileId);
        if (p.kind !== 'token-acquisition') return Promise.resolve(statusOf(p));
        const collection = requireCollection(req.collectionId);
        const running = inFlight.get(p.id);
        if (running !== undefined) return running;
        // The in-flight entry is dropped before the status is read, so every caller sees the final state.
        const promise = acquire(p, collection)
          .finally(() => inFlight.delete(p.id))
          .then(() => statusOf(p));
        inFlight.set(p.id, promise);
        return promise;
      } catch (e) {
        return Promise.reject(e);
      }
    },

    disconnect(profileId) {
      const p = requireProfile(profileId);
      generations.set(p.id, generationOf(p.id) + 1);
      inFlight.delete(p.id);
      for (const key of [...tokens.keys()]) if (key.split('|')[2] === p.id) tokens.delete(key);
      expired.delete(p.id);
      lastErrors.delete(p.id);
      return { status: statusOf(p), remoteRevocation: 'not-performed' };
    },

    resolve(ref, binding) {
      const p = findProfile(ref);
      if (p === undefined) return { ok: false, reason: 'credential-missing', message: 'The credential profile does not exist' };
      const target = envOf(p);
      if (p.environmentId !== binding.environmentId || target?.origin === undefined || target.origin !== binding.origin) {
        return { ok: false, reason: 'profile-environment-mismatch', message: 'The credential profile is bound to a different environment' };
      }
      if (schemeOf(p) !== binding.scheme) {
        return { ok: false, reason: 'unsupported-scheme', message: 'The credential profile does not provide the required scheme' };
      }
      const missing = { ok: false, reason: 'credential-missing', message: 'The credential is not configured' } as const;
      if (p.kind === 'static-bearer') {
        const token = readSecret(env, p.tokenEnv);
        return token === undefined ? missing : { ok: true, scheme: 'bearer', headerValue: `Bearer ${token}`, secrets: [token] };
      }
      if (p.kind === 'basic') {
        const username = readSecret(env, p.usernameEnv);
        const password = readSecret(env, p.passwordEnv);
        if (username === undefined || password === undefined) return missing;
        const encoded = Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
        return { ok: true, scheme: 'basic', headerValue: `Basic ${encoded}`, secrets: [encoded, password] };
      }
      const stored = liveToken(p);
      if (stored !== undefined) return { ok: true, scheme: 'bearer', headerValue: `Bearer ${stored.token}`, secrets: [stored.token] };
      if (expired.has(p.id)) return { ok: false, reason: 'credential-expired', message: 'The token has expired; authenticate again' };
      return { ok: false, reason: 'not-authenticated', message: 'Authenticate this profile before sending the request' };
    },

    isTokenOperation: (environmentId, api, method, path) =>
      config.profiles.some(
        (p) =>
          p.kind === 'token-acquisition' &&
          p.environmentId === environmentId &&
          p.api.title === api.title &&
          p.api.version === api.version &&
          p.tokenOperation.method === method &&
          p.tokenOperation.path === path,
      ),

    tokenFieldNames: () => [
      ...new Set(config.profiles.flatMap((p) => (p.kind === 'token-acquisition' ? [p.response.tokenField] : []))),
    ],

    secretValues() {
      for (const p of config.profiles) sweep(p.id);
      return [...tokens.values()].map((t) => t.token);
    },
  };
}
