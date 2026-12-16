import type { ExecuteRequest, ExecutionResult, ResolvedRequest, ResponseBody, TargetConfig } from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import type { CredentialStore } from '../security/credentials.js';
import { outboundRequest, type OutboundOptions } from '../security/outbound-http.js';
import { redactJson, redactText } from '../security/redact.js';
import { buildTargetUrl, checkRequestShape } from './request-plan.js';

/** Server-only secret source. Production wiring passes none, so protected operations are refused. */
export type CredentialResolver = (ref: string) => { scheme: 'bearer'; value: string } | undefined;

export interface ExecutorDeps {
  collections: Pick<CollectionStore, 'findOperation'>;
  registry: readonly TargetConfig[];
  credentialStore: CredentialStore;
  credentialResolver?: CredentialResolver;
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

function sanitizeBody(raw: Buffer, contentType: string | null, secrets: string[]): ResponseBody {
  if (raw.length === 0) return { kind: 'empty' };
  const type = (contentType ?? '').toLowerCase();
  const text = (): string => raw.toString('utf8');
  if (/json/.test(type)) {
    try {
      return { kind: 'json', value: redactJson(JSON.parse(text()), secrets) };
    } catch {
      return { kind: 'text', value: redactText(text(), secrets) };
    }
  }
  if (type.startsWith('text/') || /xml|html/.test(type)) return { kind: 'text', value: redactText(text(), secrets) };
  return { kind: 'binary', bytes: raw.length };
}

export function createRequestExecutor(deps: ExecutorDeps): RequestExecutor {
  const clock = deps.now ?? ((): number => performance.now());
  return {
    async execute(req) {
      const found = deps.collections.findOperation(req.collectionId, req.operationId);
      if (found === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection or operation not found');
      const { collection, operation } = found;

      const env = deps.registry.find((t) => t.id === req.environmentId);
      if (env === undefined) throw new AppError(400, 'UNKNOWN_ENVIRONMENT', 'Unknown environment');
      if (env.status !== 'enabled' || env.origin === undefined) throw new AppError(403, 'DESTINATION_DENIED', 'Environment is disabled');
      if (!env.allowedMethods.includes(operation.method)) {
        throw new AppError(403, 'DESTINATION_DENIED', `Method ${operation.method} is not allowed on this environment`);
      }

      const { headers, bodyJson } = checkRequestShape({ collection, operation, request: req });
      const bodyBuffer = bodyJson === undefined ? undefined : Buffer.from(bodyJson, 'utf8');

      const secrets: string[] = [];
      let authorization: string | undefined;
      let credentialRef: string | undefined;
      if (operation.requiresAuth) {
        const ref = req.credentialRef;
        const resolved = ref !== undefined && deps.credentialStore.has(ref) ? deps.credentialResolver?.(ref) : undefined;
        if (ref === undefined || resolved === undefined) {
          const schemes = [...new Set(operation.security.flatMap((r) => r.schemes.map((s) => s.name)))].join(', ');
          throw new AppError(
            422,
            'CREDENTIAL_UNAVAILABLE',
            `Operation requires ${schemes} authentication; no server-side credential is configured. Configure a credential reference on the server.`,
          );
        }
        authorization = `Bearer ${resolved.value}`;
        secrets.push(resolved.value);
        credentialRef = ref;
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
        ...(req.body === undefined ? {} : { body: redactJson(req.body, secrets) }),
        ...(credentialRef === undefined ? {} : { credentialRef }),
      };

      const sendHeaders: Record<string, string> = { accept: 'application/json', 'user-agent': 'secure-ai-api-test-studio', ...headers };
      if (authorization !== undefined) sendHeaders['authorization'] = authorization;
      if (bodyBuffer !== undefined) {
        sendHeaders['content-type'] = 'application/json';
        sendHeaders['content-length'] = String(bodyBuffer.length);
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
        body: sanitizeBody(result.body, contentType, secrets),
        ...(isRedirect ? { redirectBlocked: { location: safeHeaders['location'] ?? null } } : {}),
      };
    },
  };
}
