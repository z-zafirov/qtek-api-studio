import type { SchemaDialect } from '@studio/contracts';
import { Ajv2020 } from 'ajv/dist/2020.js';

export type { SchemaDialect };

type Obj = Record<string, unknown>;

export type Assertability = { ok: true } | { ok: false; reason: 'empty' | 'marker' | 'compile'; message: string };

const MARKERS = [
  ['x-studio-circular', 'circular'],
  ['x-studio-truncated', 'truncated'],
] as const;

/** Keywords that document a schema without constraining a value. */
const ANNOTATIONS = new Set(['title', 'description', 'default', 'example', 'examples', 'deprecated', 'readOnly', 'writeOnly', 'externalDocs', 'xml', '$comment']);

/** Keywords that do not constrain a value here: `format` is not validated, the rest are identifiers, definitions or hints. */
const NON_CONSTRAINING = new Set(['format', '$schema', '$id', '$anchor', '$defs', 'definitions', 'discriminator']);

/** Combinators whose members, when all empty, constrain nothing. */
const COMBINATORS = ['allOf', 'anyOf', 'oneOf'] as const;

const MAX_PATH_SEGMENT = 40;
const MAX_MESSAGE = 300;

/** Keywords whose value is data, or a map from names to schemas, not a schema. */
const DATA_KEYWORDS = new Set(['enum', 'const', 'default', 'example', 'examples', 'required']);
const SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export function dialectFor(openapiVersion: string): SchemaDialect {
  return openapiVersion.startsWith('3.1') ? 'openapi-3.1' : 'openapi-3.0';
}

function convertSchema(node: unknown, to2020: boolean): unknown {
  if (Array.isArray(node)) return node.map((n) => convertSchema(n, to2020));
  if (!isObj(node)) return node;
  const out: Obj = {};
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith('x-')) continue;
    if (DATA_KEYWORDS.has(key)) out[key] = value;
    else if (SCHEMA_MAPS.has(key) && isObj(value)) {
      out[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, convertSchema(child, to2020)]));
    } else out[key] = convertSchema(value, to2020);
  }
  if (!to2020) return out;
  if (typeof out['exclusiveMinimum'] === 'boolean') {
    if (out['exclusiveMinimum'] && typeof out['minimum'] === 'number') {
      out['exclusiveMinimum'] = out['minimum'];
      delete out['minimum'];
    } else delete out['exclusiveMinimum'];
  }
  if (typeof out['exclusiveMaximum'] === 'boolean') {
    if (out['exclusiveMaximum'] && typeof out['maximum'] === 'number') {
      out['exclusiveMaximum'] = out['maximum'];
      delete out['maximum'];
    } else delete out['exclusiveMaximum'];
  }
  if (out['nullable'] === true) {
    const type = out['type'];
    if (typeof type === 'string') out['type'] = [type, 'null'];
    else if (Array.isArray(type) && !type.includes('null')) out['type'] = [...type, 'null'];
    const values = out['enum'];
    if (Array.isArray(values) && !values.includes(null)) out['enum'] = [...values, null];
  }
  delete out['nullable'];
  return out;
}

/** Pure; returns a new schema. Converts an OpenAPI 3.0 schema object to JSON Schema 2020-12 and strips `x-*` keys. */
export function openapi30ToJsonSchema2020(schema: unknown): unknown {
  return convertSchema(schema, true);
}

function findMarker(node: unknown): string | undefined {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findMarker(n);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (!isObj(node)) return undefined;
  for (const [key, label] of MARKERS) if (key in node) return label;
  for (const value of Object.values(node)) {
    const hit = findMarker(value);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** Judged on the converted schema: `true`, `{nullable:true}` and `{allOf:[{}]}` enforce nothing either. */
function isEmptySchema(schema: unknown): boolean {
  if (schema === true) return true;
  if (!isObj(schema)) return false;
  return Object.entries(schema).every(([key, value]) => {
    if (ANNOTATIONS.has(key) || NON_CONSTRAINING.has(key) || key.startsWith('x-')) return true;
    return (COMBINATORS as readonly string[]).includes(key) && Array.isArray(value) && value.every(isEmptySchema);
  });
}

/** Pure. The 2020-12 form of an OpenAPI schema, as the validator sees it (also embedded in exported suites). */
export function toAjvSchema(schema: unknown, dialect: SchemaDialect): unknown {
  return dialect === 'openapi-3.0' ? openapi30ToJsonSchema2020(schema) : convertSchema(schema, false);
}

/** Single source of truth for the validator: exported suites embed these same values. */
export const AJV_OPTIONS = Object.freeze({
  strict: true,
  strictTypes: false,
  strictTuples: false,
  strictRequired: false,
  validateFormats: false,
  allErrors: false,
  logger: false,
});
export const AJV_NOOP_KEYWORDS = ['example', 'xml', 'externalDocs', 'discriminator'] as const;

function compile(schema: unknown, dialect: SchemaDialect) {
  const ajv = new Ajv2020({ ...AJV_OPTIONS });
  for (const keyword of AJV_NOOP_KEYWORDS) ajv.addKeyword(keyword);
  return ajv.compile(toAjvSchema(schema, dialect) as Obj);
}

export function checkSchemaAssertable(schema: unknown, dialect: SchemaDialect): Assertability {
  const marker = findMarker(schema);
  if (marker !== undefined) return { ok: false, reason: 'marker', message: `Schema not assertable (${marker})` };
  if (isEmptySchema(toAjvSchema(schema, dialect))) return { ok: false, reason: 'empty', message: 'Schema not assertable (empty)' };
  try {
    compile(schema, dialect);
    return { ok: true };
  } catch {
    return { ok: false, reason: 'compile', message: 'Schema not assertable (does not compile)' };
  }
}

/** Pointer segments come from response keys, so each one is capped. */
function capPath(path: string): string {
  return path
    .split('/')
    .map((segment) => (segment.length > MAX_PATH_SEGMENT ? `${segment.slice(0, MAX_PATH_SEGMENT)}…` : segment))
    .join('/');
}

export function validateAgainstSchema(value: unknown, schema: unknown, dialect: SchemaDialect): { ok: true } | { ok: false; message: string } {
  let validate: ReturnType<typeof compile>;
  try {
    validate = compile(schema, dialect);
  } catch {
    return { ok: false, message: 'Schema not assertable (does not compile)' };
  }
  if (validate(value)) return { ok: true };
  const errors = validate.errors ?? [];
  const listed = errors.slice(0, 5).map((e) => `${e.instancePath === '' ? '/' : capPath(e.instancePath)} ${e.keyword}`);
  const message = `Body does not match the schema: ${listed.join('; ')}`;
  return { ok: false, message: message.length > MAX_MESSAGE ? `${message.slice(0, MAX_MESSAGE)}…` : message };
}
