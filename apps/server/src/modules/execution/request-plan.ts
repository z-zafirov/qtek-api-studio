import type { ApiCollection, ApiOperation, ApiRequest, TargetConfig } from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import { evaluateDestination } from '../security/target-policy.js';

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

function validationFailed(details: Detail[], message = 'Request validation failed'): AppError {
  return new AppError(400, 'VALIDATION_FAILED', message, details);
}

/** Whether the server owns this header: protected names and prefixes, and the header names of the collection's apiKey schemes. */
export function isServerManagedHeader(name: string, collection: ApiCollection): boolean {
  const lower = name.toLowerCase();
  return (
    PROTECTED_HEADERS.has(lower) ||
    PROTECTED_PREFIXES.some((p) => lower.startsWith(p)) ||
    collection.securitySchemes.some((s) => s.type === 'apiKey' && s.in === 'header' && s.paramName?.toLowerCase() === lower)
  );
}

function checkHeaders(headers: Record<string, string>, collection: ApiCollection): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (!HEADER_NAME.test(name)) throw validationFailed([{ path: `headers.${name}`, message: 'Invalid header name' }], 'Invalid header name');
    if (/[\r\n\0]/.test(value)) throw validationFailed([{ path: `headers.${name}`, message: 'Invalid header value' }], 'Invalid header value');
    if (isServerManagedHeader(name, collection)) {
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

export interface RequestShapeInput {
  collection: ApiCollection;
  operation: ApiOperation;
  request: Pick<ApiRequest, 'pathParams' | 'queryParams' | 'headers' | 'body'>;
}

/**
 * Pure. Refuses a request the executor would refuse before it needs a credential or a URL, in the executor's order:
 * unsupported serialization, unknown or missing parameters, protected headers, then the JSON body.
 */
export function checkRequestShape(input: RequestShapeInput): { headers: Record<string, string>; bodyJson?: string } {
  const { collection, operation, request: req } = input;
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

  const headers = checkHeaders(req.headers, collection);

  const jsonMedia = Object.keys(operation.requestSchema?.content ?? {}).some((m) => /json/i.test(m));
  if (req.body !== undefined) {
    if (!jsonMedia) throw validationFailed([{ path: 'body', message: 'This operation does not accept a JSON body' }], 'This operation does not accept a request body');
    return { headers, bodyJson: JSON.stringify(req.body) };
  }
  if (operation.requestSchema?.required === true && jsonMedia) {
    throw validationFailed([{ path: 'body', message: 'Request body is required' }]);
  }
  return { headers };
}

export interface TargetUrlInput {
  operation: ApiOperation;
  environment: TargetConfig;
  pathParams: Record<string, string>;
  queryParams: Record<string, string>;
  registry: readonly TargetConfig[];
}

/** Pure. The final URL on the selected environment: encoded path, sorted query, then the destination check. */
export function buildTargetUrl(input: TargetUrlInput): URL {
  const { operation, environment: env, registry } = input;
  const url = new URL(env.origin as string);
  url.pathname = substitutePath(operation, input.pathParams);
  const search = new URLSearchParams();
  for (const key of Object.keys(input.queryParams).sort()) search.append(key, input.queryParams[key] as string);
  url.search = search.toString();
  const decision = evaluateDestination(url.href, operation.method, registry);
  if (!decision.allowed || decision.targetId !== env.id) {
    throw new AppError(403, 'DESTINATION_DENIED', 'Final URL is not on the selected environment', [
      { path: 'url', message: decision.allowed ? 'ENVIRONMENT_MISMATCH' : decision.reason },
    ]);
  }
  return url;
}
