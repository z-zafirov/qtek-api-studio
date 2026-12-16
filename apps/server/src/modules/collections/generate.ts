import type {
  ApiCollection,
  ApiOperation,
  CollectionProvenance,
  MediaTypeDefinition,
  OAuthFlowSummary,
  ParameterDefinition,
  RequestSchema,
  ResponseSchema,
  SecurityRequirement,
  SecuritySchemeSummary,
} from '@studio/contracts';
import { createHash } from 'node:crypto';
import { AppError } from '../../http/errors.js';
import { boundSchema, newBoundContext, type BoundContext } from './bound.js';

type Obj = Record<string, unknown>;

export interface GenerateMeta {
  provenance: CollectionProvenance;
  openapiVersion: string;
  idSeed: string;
}

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch'] as const;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function isPrimitiveSchema(schema: unknown): boolean {
  if (!isObj(schema)) return true;
  const type = schema['type'];
  if (type !== undefined) {
    const types = Array.isArray(type) ? type : [type];
    return !types.some((t) => t === 'array' || t === 'object');
  }
  for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
    const members = schema[key];
    if (Array.isArray(members)) return members.every(isPrimitiveSchema);
  }
  return schema['properties'] === undefined && schema['items'] === undefined;
}

function serialization(p: Obj, location: ParameterDefinition['in']): ParameterDefinition['serialization'] {
  const defaults = location === 'query' || location === 'cookie' ? 'form' : 'simple';
  const style = str(p['style']) ?? defaults;
  const explode = typeof p['explode'] === 'boolean' ? p['explode'] : style === 'form';
  const supportedStyle = (location === 'query' && style === 'form') || (location !== 'query' && location !== 'cookie' && style === 'simple');
  const supported = supportedStyle && p['content'] === undefined && p['schema'] !== undefined && isPrimitiveSchema(p['schema']);
  return { style, explode, supported };
}

function mediaTypes(content: unknown, ctx: BoundContext): Record<string, MediaTypeDefinition> {
  const out: Record<string, MediaTypeDefinition> = {};
  if (!isObj(content)) return out;
  for (const [type, def] of Object.entries(content)) {
    const m: MediaTypeDefinition = {};
    if (isObj(def)) {
      if (def['schema'] !== undefined) m.schema = boundSchema(def['schema'], ctx);
      if (def['example'] !== undefined) m.example = boundSchema(def['example'], ctx);
      if (isObj(def['examples'])) m.examples = boundSchema(def['examples'], ctx) as Record<string, unknown>;
    }
    out[type] = m;
  }
  return out;
}

function parameter(raw: Obj, ctx: BoundContext, warnings: string[], where: string): ParameterDefinition {
  const location = raw['in'];
  const name = str(raw['name']);
  if (location !== 'path' && location !== 'query' && location !== 'header' && location !== 'cookie') {
    throw new AppError(400, 'SPEC_INVALID', `A parameter of ${where} has no valid "in" location`);
  }
  if (name === undefined || name === '') throw new AppError(400, 'SPEC_INVALID', `A parameter of ${where} has no name`);
  const ser = serialization(raw, location);
  if (!ser.supported) warnings.push(`Parameter ${name} (${location}) of ${where} uses an unsupported serialization`);
  const p: ParameterDefinition = {
    name,
    in: location,
    required: location === 'path' ? true : raw['required'] === true,
    deprecated: raw['deprecated'] === true,
    serialization: ser,
  };
  const description = str(raw['description']);
  if (description !== undefined) p.description = description;
  if (raw['schema'] !== undefined) p.schema = boundSchema(raw['schema'], ctx);
  if (raw['example'] !== undefined) p.example = boundSchema(raw['example'], ctx);
  if (isObj(raw['examples'])) p.examples = boundSchema(raw['examples'], ctx) as Record<string, unknown>;
  return p;
}

function securityRequirements(value: unknown): SecurityRequirement[] {
  return arr(value).filter(isObj).map((req) => ({
    schemes: Object.entries(req).map(([name, scopes]) => ({ name, scopes: arr(scopes).filter((s): s is string => typeof s === 'string') })),
  }));
}

const FLOW_TYPES = ['implicit', 'password', 'clientCredentials', 'authorizationCode'] as const;

function oauthFlows(value: unknown): OAuthFlowSummary[] {
  if (!isObj(value)) return [];
  const out: OAuthFlowSummary[] = [];
  for (const type of FLOW_TYPES) {
    const raw = value[type];
    if (!isObj(raw)) continue;
    const scopes = isObj(raw['scopes'])
      ? Object.entries(raw['scopes']).map(([name, d]) => (typeof d === 'string' ? { name, description: d } : { name }))
      : [];
    const flow: OAuthFlowSummary = { type, scopes };
    for (const key of ['authorizationUrl', 'tokenUrl', 'refreshUrl'] as const) {
      const v = str(raw[key]);
      if (v !== undefined) flow[key] = v;
    }
    out.push(flow);
  }
  return out;
}

function securitySchemes(doc: Obj): SecuritySchemeSummary[] {
  const schemes = isObj(doc['components']) && isObj(doc['components']['securitySchemes']) ? doc['components']['securitySchemes'] : {};
  const out: SecuritySchemeSummary[] = [];
  for (const [name, raw] of Object.entries(schemes)) {
    if (!isObj(raw)) continue;
    const type = raw['type'];
    if (type !== 'http' && type !== 'apiKey' && type !== 'oauth2' && type !== 'openIdConnect' && type !== 'mutualTLS') continue;
    const s: SecuritySchemeSummary = { name, type };
    const scheme = str(raw['scheme']);
    if (scheme !== undefined) s.scheme = scheme;
    const bearerFormat = str(raw['bearerFormat']);
    if (bearerFormat !== undefined) s.bearerFormat = bearerFormat;
    const where = raw['in'];
    if (where === 'query' || where === 'header' || where === 'cookie') s.in = where;
    const paramName = str(raw['name']);
    if (paramName !== undefined) s.paramName = paramName;
    const description = str(raw['description']);
    if (description !== undefined) s.description = description;
    const openIdConnectUrl = str(raw['openIdConnectUrl']);
    if (openIdConnectUrl !== undefined) s.openIdConnectUrl = openIdConnectUrl;
    const flows = oauthFlows(raw['flows']);
    if (flows.length > 0) s.flows = flows;
    out.push(s);
  }
  return out;
}

function operationIdFor(method: string, path: string, operationId: unknown, used: Set<string>): string {
  const sanitized = typeof operationId === 'string' ? operationId.replace(/[^A-Za-z0-9_.-]/g, '_') : '';
  const base = sanitized !== '' ? sanitized : `${method}_${path.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
  used.add(id);
  return id;
}

export function generateCollection(doc: Obj, meta: GenerateMeta): { collection: ApiCollection; warnings: string[] } {
  const warnings: string[] = [];
  const ctx = newBoundContext();
  const used = new Set<string>();
  const operations: ApiOperation[] = [];
  const paths = isObj(doc['paths']) ? doc['paths'] : {};
  const globalSecurity = doc['security'];

  for (const [path, item] of Object.entries(paths)) {
    if (!isObj(item)) continue;
    if (isObj(item['trace'])) warnings.push(`TRACE operation ${path} skipped: not permitted by policy`);
    for (const method of METHODS) {
      const op = item[method];
      if (!isObj(op)) continue;
      const where = `${method.toUpperCase()} ${path}`;
      const merged = new Map<string, Obj>();
      for (const p of [...arr(item['parameters']), ...arr(op['parameters'])]) {
        if (isObj(p)) merged.set(`${String(p['in'])}:${String(p['name'])}`, p);
      }
      const securitySource: ApiOperation['securitySource'] = 'security' in op ? 'operation' : globalSecurity !== undefined ? 'global' : 'none';
      const security = securityRequirements(securitySource === 'operation' ? op['security'] : globalSecurity);
      const operation: ApiOperation = {
        id: operationIdFor(method, path, op['operationId'], used),
        method: method.toUpperCase() as ApiOperation['method'],
        path,
        tags: arr(op['tags']).filter((t): t is string => typeof t === 'string'),
        deprecated: op['deprecated'] === true,
        security,
        requiresAuth: security.length > 0 && security.every((r) => r.schemes.length > 0),
        securitySource,
        authOptional: security.some((r) => r.schemes.length === 0) && security.some((r) => r.schemes.length > 0),
        parameters: [...merged.values()].map((p) => parameter(p, ctx, warnings, where)),
        responses: {},
      };
      if (typeof op['operationId'] === 'string') operation.originalOperationId = op['operationId'];
      const summary = str(op['summary']);
      if (summary !== undefined) operation.summary = summary;
      const description = str(op['description']);
      if (description !== undefined) operation.description = description;
      if (isObj(op['requestBody'])) {
        const rb = op['requestBody'];
        const requestSchema: RequestSchema = { required: rb['required'] === true, content: mediaTypes(rb['content'], ctx) };
        const d = str(rb['description']);
        if (d !== undefined) requestSchema.description = d;
        operation.requestSchema = requestSchema;
      }
      if (isObj(op['responses'])) {
        for (const [statusCode, r] of Object.entries(op['responses'])) {
          const response: ResponseSchema = { statusCode, content: isObj(r) ? mediaTypes(r['content'], ctx) : {} };
          const d = isObj(r) ? str(r['description']) : undefined;
          if (d !== undefined) response.description = d;
          operation.responses[statusCode] = response;
        }
      }
      operations.push(operation);
    }
  }

  const info = isObj(doc['info']) ? doc['info'] : {};
  const tags = arr(doc['tags']).filter(isObj).flatMap((t) => {
    const name = str(t['name']);
    if (name === undefined) return [];
    const d = str(t['description']);
    return [d === undefined ? { name } : { name, description: d }];
  });
  const declaredServers = arr(doc['servers']).filter(isObj).flatMap((s) => {
    const url = str(s['url']);
    if (url === undefined) return [];
    const d = str(s['description']);
    return [d === undefined ? { url } : { url, description: d }];
  });
  const collection: ApiCollection = {
    id: `col_${createHash('sha256').update(meta.idSeed).digest('hex').slice(0, 16)}`,
    title: str(info['title']) ?? 'Untitled',
    version: str(info['version']) ?? '',
    openapiVersion: meta.openapiVersion,
    provenance: meta.provenance,
    declaredServers,
    tags,
    securitySchemes: securitySchemes(doc),
    globalSecurity: securityRequirements(globalSecurity),
    operations,
  };
  const description = str(info['description']);
  if (description !== undefined) collection.description = description;
  return { collection, warnings };
}
