import type { ApiCollection, TargetConfig } from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import type { CredentialProfileConfig } from './auth-config.js';
import { outboundRequest, type OutboundOptions } from './outbound-http.js';
import { redactText } from './redact.js';
import { evaluateTokenDestination } from './target-policy.js';

type TokenProfileConfig = Extract<CredentialProfileConfig, { kind: 'token-acquisition' }>;

export interface AcquireTokenInput {
  profile: TokenProfileConfig;
  collection: ApiCollection;
  environment: TargetConfig;
  username: string;
  password: string;
  registry: readonly TargetConfig[];
  outbound: OutboundOptions;
  now: () => number;
}

export type AcquireTokenResult =
  | { ok: true; token: string; acquiredAt: number; expiresAt: number }
  | { ok: false; error: AppError };

const MAX_TOKEN_LENGTH = 4096;
const MAX_EXPIRES_IN_SECONDS = 86_400;
const TOKEN_PATTERN = /^[\x21-\x7e]+$/;
const USER_AGENT = 'qtek-api-test-studio/auth';

const specMismatch = (): AppError =>
  new AppError(503, 'AUTH_CONFIG_INVALID', 'The token operation in the imported spec does not match the profile');
const authFailed = (message: string): AppError => new AppError(502, 'AUTH_FAILED', message);
const contractMismatch = (): AppError => authFailed('Token response did not match the documented contract');

function hasProperties(schema: unknown, names: readonly string[]): boolean {
  if (typeof schema !== 'object' || schema === null || !('properties' in schema)) return false;
  const props = schema.properties;
  if (typeof props !== 'object' || props === null) return false;
  return names.every((n) => Object.prototype.hasOwnProperty.call(props, n));
}

function specMatches(input: AcquireTokenInput): boolean {
  const { profile, collection } = input;
  if (profile.request.contentType !== 'application/json') return false;
  if (collection.title !== profile.api.title || collection.version !== profile.api.version) return false;
  const op = collection.operations.find(
    (o) => o.method === profile.tokenOperation.method && o.path === profile.tokenOperation.path,
  );
  if (op === undefined) return false;
  const requestMedia = op.requestSchema?.content[profile.request.contentType];
  if (requestMedia === undefined) return false;
  if (!hasProperties(requestMedia.schema, [profile.request.usernameField, profile.request.passwordField])) return false;
  const responseNames = [profile.response.tokenField, profile.response.expiresInField];
  return Object.values(op.responses).some(
    (r) => /^2\d\d$/.test(r.statusCode) && hasProperties(r.content['application/json']?.schema, responseNames),
  );
}

function parseTokenResponse(
  profile: TokenProfileConfig,
  body: Buffer,
): { token: string; expiresIn: number } | undefined {
  let json: unknown;
  try {
    json = JSON.parse(body.toString('utf8'));
  } catch {
    return undefined;
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return undefined;
  const get = (name: string): unknown => (Object.prototype.hasOwnProperty.call(json, name) ? (json as Record<string, unknown>)[name] : undefined);
  const token = get(profile.response.tokenField);
  if (typeof token !== 'string' || token.length < 1 || token.length > MAX_TOKEN_LENGTH || !TOKEN_PATTERN.test(token)) return undefined;
  if (profile.response.tokenTypeField !== undefined) {
    const type = get(profile.response.tokenTypeField);
    if (type !== undefined && (typeof type !== 'string' || type.toLowerCase() !== 'bearer')) return undefined;
  }
  const expiresIn = get(profile.response.expiresInField);
  if (typeof expiresIn !== 'number' || !Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_EXPIRES_IN_SECONDS) {
    return undefined;
  }
  return { token, expiresIn };
}

/** One documented JSON login against the exact token path. No redirect following, no retry. */
export async function acquireToken(input: AcquireTokenInput): Promise<AcquireTokenResult> {
  const { profile, environment, username, password, registry, outbound, now } = input;
  if (!specMatches(input)) return { ok: false, error: specMismatch() };
  if (environment.origin === undefined) return { ok: false, error: specMismatch() };

  const rawUrl = `${environment.origin}${profile.tokenOperation.path}`;
  const decision = evaluateTokenDestination(rawUrl, profile.tokenOperation, registry);
  if (!decision.allowed) return { ok: false, error: authFailed(`Token destination refused: ${decision.reason}`) };

  const body = Buffer.from(
    JSON.stringify({ [profile.request.usernameField]: username, [profile.request.passwordField]: password }),
    'utf8',
  );
  const result = await outboundRequest(
    {
      url: new URL(rawUrl),
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'content-length': String(body.length),
        'user-agent': USER_AGENT,
      },
      body,
      target: environment,
    },
    outbound,
  );
  if (result.kind === 'error') {
    return { ok: false, error: authFailed(redactText(`Token request failed: ${result.code}`, [password, username])) };
  }
  if (result.status < 200 || result.status > 299) {
    return { ok: false, error: authFailed(`Token endpoint answered HTTP ${result.status}`) };
  }
  const contentType = result.headers['content-type'];
  const mediaType = (Array.isArray(contentType) ? contentType[0] : contentType)?.split(';')[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') return { ok: false, error: contractMismatch() };
  const parsed = parseTokenResponse(profile, result.body);
  if (parsed === undefined) return { ok: false, error: contractMismatch() };
  const acquiredAt = now();
  return { ok: true, token: parsed.token, acquiredAt, expiresAt: acquiredAt + parsed.expiresIn * 1000 };
}
