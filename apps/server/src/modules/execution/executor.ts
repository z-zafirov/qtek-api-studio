import type { AuthSchemeKind, BlockReason, ExecuteRequest, ExecutionResult, ResolvedRequest, ResponseBody, TargetConfig } from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import type { AuthManager } from '../security/auth-manager.js';
import { syntheticInvalid } from '../security/auth-manager.js';
import type { AuthorizationPolicy } from '../security/authorization-policy.js';
import type { CredentialStore } from '../security/credentials.js';
import { checkOperationAuth } from '../security/operation-auth.js';
import { outboundRequest, type OutboundOptions } from '../security/outbound-http.js';
import { redactJson, redactText } from '../security/redact.js';
import { buildTargetUrl, checkRequestShape } from './request-plan.js';

export interface CredentialBinding {
  environmentId: string;
  origin: string;
  scheme: AuthSchemeKind;
}

/** Server-only secret source. Production wiring passes none, so protected operations are refused. */
export type CredentialResolver = (ref: string, binding: CredentialBinding) => { scheme: 'bearer' | 'basic'; value: string } | undefined;

export type ExecutorAuth = Pick<AuthManager, 'resolve' | 'isTokenOperation' | 'profiles' | 'secretValues' | 'tokenFieldNames'>;

/** Wraps the legacy resolver seam as an auth source. It stays subject to the authorization policy. */
export function adaptCredentialResolver(
  store: CredentialStore,
  resolver: CredentialResolver | undefined,
  registry: readonly TargetConfig[],
): ExecutorAuth {
  return {
    profiles: () =>
      store.listRefs().map((r) => ({ id: r.id, label: r.label, kind: 'static-bearer' as const, scheme: 'bearer' as const, environmentId: registry[0]?.id ?? '' })),
    resolve(ref, binding) {
      const found = store.has(ref) ? resolver?.(ref, binding) : undefined;
      if (found === undefined) return { ok: false, reason: 'credential-missing', message: 'The credential is not configured' };
      if (found.scheme !== binding.scheme) {
        return { ok: false, reason: 'unsupported-scheme', message: 'The credential does not provide the required scheme' };
      }
      const prefix = found.scheme === 'bearer' ? 'Bearer' : 'Basic';
      return { ok: true, scheme: found.scheme, headerValue: `${prefix} ${found.value}`, secrets: [found.value] };
    },
    isTokenOperation: () => false,
    tokenFieldNames: () => [],
    secretValues: () => [],
  };
}

export interface ExecutorDeps {
  collections: Pick<CollectionStore, 'findOperation'>;
  registry: readonly TargetConfig[];
  credentialStore: CredentialStore;
  credentialResolver?: CredentialResolver;
  policy: AuthorizationPolicy;
  auth?: ExecutorAuth;
  outbound: OutboundOptions;
  now?: () => number;
}

export interface RequestExecutor {
  execute(req: ExecuteRequest): Promise<ExecutionResult>;
}

const SAFE_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'date',
  'cache-control',
  'etag',
  'last-modified',
  'vary',
  'allow',
  'retry-after',
  'x-request-id',
  'content-language',
  'www-authenticate',
  'location',
];

function safeLocation(location: string, base: URL): string | null {
  try {
    const url = new URL(location, base);
    return url.origin === base.origin ? `${url.pathname}${url.search}` : `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

function refusalFor(reason: BlockReason, message: string, schemes: string): AppError {
  switch (reason) {
    case 'environment-unknown':
      return new AppError(400, 'UNKNOWN_ENVIRONMENT', 'Unknown environment', undefined, reason);
    case 'environment-disabled':
    case 'method-not-allowed':
      return new AppError(403, 'DESTINATION_DENIED', message, undefined, reason);
    case 'credential-missing':
      return new AppError(
        422,
        'CREDENTIAL_UNAVAILABLE',
        `Operation requires ${schemes} authentication; no server-side credential is configured. Configure a credential reference on the server.`,
        undefined,
        reason,
      );
    case 'no-authorization-rule':
    case 'profile-not-permitted':
    case 'resource-not-test-owned':
    case 'token-operation-reserved':
      return new AppError(403, 'AUTHORIZATION_DENIED', message, undefined, reason);
    case 'confirmation-required':
      return new AppError(428, 'CONFIRMATION_REQUIRED', message, undefined, reason);
    case 'unresolved-precondition':
      return new AppError(422, 'PRECONDITION_UNRESOLVED', message, undefined, reason);
    default:
      return new AppError(422, 'CREDENTIAL_UNAVAILABLE', message, undefined, reason);
  }
}

function sanitizeBody(raw: Buffer, contentType: string | null, secrets: string[], extraKeys: readonly string[]): ResponseBody {
  if (raw.length === 0) return { kind: 'empty' };
  const type = (contentType ?? '').toLowerCase();
  const text = (): string => raw.toString('utf8');
  if (/json/.test(type)) {
    try {
      return { kind: 'json', value: redactJson(JSON.parse(text()), secrets, extraKeys) };
    } catch {
      return { kind: 'text', value: redactText(text(), secrets) };
    }
  }
  if (type.startsWith('text/') || /xml|html/.test(type)) return { kind: 'text', value: redactText(text(), secrets) };
  return { kind: 'binary', bytes: raw.length };
}

export function createRequestExecutor(deps: ExecutorDeps): RequestExecutor {
  const legacyAuth = adaptCredentialResolver(deps.credentialStore, deps.credentialResolver, deps.registry);
  const clock = deps.now ?? ((): number => performance.now());
  return {
    async execute(req) {
      const auth = deps.auth ?? legacyAuth;
      const found = deps.collections.findOperation(req.collectionId, req.operationId);
      if (found === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection or operation not found');
      const { collection, operation } = found;

      const env = deps.registry.find((t) => t.id === req.environmentId);
      const checked = checkOperationAuth(
        {
          collection,
          operation,
          environment: env,
          ...(req.credentialRef === undefined ? {} : { credentialRef: req.credentialRef }),
          ...(req.authIntent === undefined ? {} : { authIntent: req.authIntent }),
          ...(req.confirmStateChange === undefined ? {} : { confirmStateChange: req.confirmStateChange }),
          pathParams: req.pathParams,
          queryParams: req.queryParams,
          headers: req.headers,
        },
        { policy: deps.policy, auth },
      );
      const first = checked.blocked[0];
      if (first !== undefined) {
        const schemes = checked.schemes.join(', ');
        throw refusalFor(first.reason, first.message, schemes);
      }
      if (env === undefined || env.origin === undefined) throw new AppError(403, 'DESTINATION_DENIED', 'Environment is disabled');

      const { headers, bodyJson } = checkRequestShape({ collection, operation, request: req });
      const bodyBuffer = bodyJson === undefined ? undefined : Buffer.from(bodyJson, 'utf8');

      const secrets: string[] = [...auth.secretValues()];
      const extraKeys = auth.tokenFieldNames();
      let authorization: string | undefined;
      let credentialRef: string | undefined;
      const plan = checked.plan;
      if (plan?.kind === 'credential') {
        const resolved = auth.resolve(plan.ref, { environmentId: env.id, origin: env.origin, scheme: plan.scheme });
        if (!resolved.ok) throw refusalFor(resolved.reason, resolved.message, checked.schemes.join(', '));
        secrets.push(...resolved.secrets);
        credentialRef = plan.ref;
      } else if (plan?.kind === 'synthetic-invalid') {
        authorization = plan.scheme === 'bearer' ? `Bearer ${syntheticInvalid('bearer')}` : syntheticInvalid('basic');
      }

      const url = buildTargetUrl({ operation, environment: env, pathParams: req.pathParams, queryParams: req.queryParams, registry: deps.registry });

      const resolvedRequest: ResolvedRequest = {
        method: operation.method,
        pathTemplate: operation.path,
        url: url.href,
        environmentId: env.id,
        pathParams: { ...req.pathParams },
        queryParams: { ...req.queryParams },
        headers,
        ...(req.body === undefined ? {} : { body: redactJson(req.body, secrets, extraKeys) }),
        ...(credentialRef === undefined ? {} : { credentialRef }),
      };

      const sendHeaders: Record<string, string> = { accept: 'application/json', 'user-agent': 'secure-ai-api-test-studio', ...headers };
      if (authorization !== undefined) sendHeaders['authorization'] = authorization;
      if (bodyBuffer !== undefined) {
        sendHeaders['content-type'] = 'application/json';
        sendHeaders['content-length'] = String(bodyBuffer.length);
      }

      // Dispatch recheck: the token may have expired or been disconnected since the check above.
      if (plan?.kind === 'credential') {
        const again = auth.resolve(plan.ref, { environmentId: env.id, origin: env.origin, scheme: plan.scheme });
        if (!again.ok) throw refusalFor(again.reason, again.message, checked.schemes.join(', '));
        secrets.push(...again.secrets);
        sendHeaders['authorization'] = again.headerValue;
      }

      const started = clock();
      const result = await outboundRequest(
        { url, method: operation.method, headers: sendHeaders, target: env, ...(bodyBuffer === undefined ? {} : { body: bodyBuffer }) },
        deps.outbound,
      );
      const durationMs = Math.max(0, clock() - started);

      if (result.kind === 'error') {
        if (result.code === 'ADDRESS_BLOCKED') throw new AppError(403, 'DESTINATION_DENIED', 'Destination address is not permitted');
        return { outcome: 'transport-error', request: resolvedRequest, durationMs, error: { code: result.code, message: redactText(result.message, secrets) } };
      }

      const safeHeaders: Record<string, string> = {};
      for (const name of SAFE_RESPONSE_HEADERS) {
        const raw = result.headers[name];
        const value = Array.isArray(raw) ? raw.join(', ') : raw;
        if (value === undefined) continue;
        const shown = name === 'location' ? (safeLocation(value, url) ?? '') : value;
        safeHeaders[name] = redactText(shown, secrets);
      }
      const contentType = safeHeaders['content-type'] ?? null;
      const isRedirect = result.status >= 300 && result.status < 400;
      return {
        outcome: 'response',
        request: resolvedRequest,
        statusCode: result.status,
        statusText: redactText(result.statusText, secrets),
        durationMs,
        contentType,
        safeHeaders,
        body: sanitizeBody(result.body, contentType, secrets, extraKeys),
        ...(isRedirect ? { redirectBlocked: { location: safeHeaders['location'] ?? null } } : {}),
      };
    },
  };
}
