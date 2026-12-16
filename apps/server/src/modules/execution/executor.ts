import type { ApiOperation, ExecuteRequest, ExecutionResult, ResolvedRequest, ResponseBody, TargetConfig } from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import type { CredentialStore } from '../security/credentials.js';
import { outboundRequest, type OutboundOptions } from '../security/outbound-http.js';
import { redactJson, redactText } from '../security/redact.js';
import { evaluateDestination } from '../security/target-policy.js';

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

type Detail = { path: string; message: string };

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const PROTECTED_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'host',
  'content-length',
  'content-type',
  'transfer-encoding',
  'connection',
  'upgrade',
  'te',
  'trailer',
  'keep-alive',
  'expect',
  'forwarded',
  'x-real-ip',
]);
const PROTECTED_PREFIXES = ['x-forwarded-', 'proxy-', 'sec-'];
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

function validationFailed(details: Detail[], message = 'Request validation failed'): AppError {
  return new AppError(400, 'VALIDATION_FAILED', message, details);
}

function checkHeaders(headers: Record<string, string>, collectionSchemes: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const declaredByScheme = new Set(collectionSchemes.map((n) => n.toLowerCase()));
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (!HEADER_NAME.test(name)) throw validationFailed([{ path: `headers.${name}`, message: 'Invalid header name' }], 'Invalid header name');
    if (/[\r\n\0]/.test(value)) throw validationFailed([{ path: `headers.${name}`, message: 'Invalid header value' }], 'Invalid header value');
    if (PROTECTED_HEADERS.has(lower) || PROTECTED_PREFIXES.some((p) => lower.startsWith(p)) || declaredByScheme.has(lower)) {
      throw validationFailed([{ path: `headers.${name}`, message: 'Managed by the server' }], `Header ${name} is managed by the server`);
    }
    out[lower] = value;
  }
  return out;
}

function substitutePath(operation: ApiOperation, pathParams: Record<string, string>): string {
  return operation.path.replace(/\{([^}]+)\}/g, (_m, name: string) => {
    const value = pathParams[name] ?? '';
    if (value === '' || value === '.' || value === '..') {
      throw validationFailed([{ path: `pathParams.${name}`, message: 'Invalid path value' }], 'Invalid path parameter value');
    }
    return encodeURIComponent(value);
  });
}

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

      const declared = (location: 'path' | 'query' | 'header') => operation.parameters.filter((p) => p.in === location);
      const supplied: Record<'path' | 'query' | 'header', Record<string, string>> = {
        path: req.pathParams,
        query: req.queryParams,
        header: req.headers,
      };
      const field = { path: 'pathParams', query: 'queryParams', header: 'headers' } as const;
      for (const location of ['path', 'query', 'header'] as const) {
        for (const p of declared(location)) {
          if (supplied[location][p.name] !== undefined && !p.serialization.supported) {
            throw new AppError(400, 'UNSUPPORTED_SERIALIZATION', `Parameter ${p.name} uses an unsupported serialization (${p.serialization.style})`);
          }
        }
      }
      const details: Detail[] = [];
      for (const location of ['path', 'query'] as const) {
        const known = new Set(declared(location).map((p) => p.name));
        for (const key of Object.keys(supplied[location])) {
          if (!known.has(key)) details.push({ path: `${field[location]}.${key}`, message: 'Unknown parameter' });
        }
      }
      for (const location of ['path', 'query', 'header'] as const) {
        for (const p of declared(location)) {
          const present = Object.keys(supplied[location]).some((k) => (location === 'header' ? k.toLowerCase() === p.name.toLowerCase() : k === p.name));
          if (p.required && !present) details.push({ path: `${field[location]}.${p.name}`, message: 'Required parameter is missing' });
        }
      }
      if (details.length > 0) throw validationFailed(details);

      const headers = checkHeaders(
        req.headers,
        collection.securitySchemes.flatMap((s) => (s.type === 'apiKey' && s.in === 'header' && s.paramName !== undefined ? [s.paramName] : [])),
      );

      const jsonMedia = Object.keys(operation.requestSchema?.content ?? {}).some((m) => /json/i.test(m));
      let bodyBuffer: Buffer | undefined;
      if (req.body !== undefined) {
        if (!jsonMedia) throw validationFailed([{ path: 'body', message: 'This operation does not accept a JSON body' }], 'This operation does not accept a request body');
        bodyBuffer = Buffer.from(JSON.stringify(req.body), 'utf8');
      } else if (operation.requestSchema?.required === true && jsonMedia) {
        throw validationFailed([{ path: 'body', message: 'Request body is required' }]);
      }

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

      const url = new URL(env.origin);
      url.pathname = substitutePath(operation, req.pathParams);
      const search = new URLSearchParams();
      for (const key of Object.keys(req.queryParams).sort()) search.append(key, req.queryParams[key] as string);
      url.search = search.toString();
      const decision = evaluateDestination(url.href, operation.method, deps.registry);
      if (!decision.allowed || decision.targetId !== env.id) {
        throw new AppError(403, 'DESTINATION_DENIED', 'Final URL is not on the selected environment', [
          { path: 'url', message: decision.allowed ? 'ENVIRONMENT_MISMATCH' : decision.reason },
        ]);
      }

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
