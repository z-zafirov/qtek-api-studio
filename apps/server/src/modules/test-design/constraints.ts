import type { ParameterDefinition, SchemaDialect } from '@studio/contracts';

type Obj = Record<string, unknown>;
type Scalar = string | number | boolean;

export interface Constraints {
  type?: 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array';
  nullable: boolean;
  enum?: readonly Scalar[];
  minLength?: number;
  maxLength?: number;
  minimum?: { value: number; exclusive: boolean };
  maximum?: { value: number; exclusive: boolean };
  /** Keyword names present but not used for derivation. */
  unsupported: string[];
  opaque?: 'circular' | 'truncated';
}

const ANNOTATIONS = new Set(['title', 'description', 'default', 'example', 'examples', 'deprecated', 'readOnly', 'writeOnly', 'externalDocs', 'xml', '$comment']);
const DERIVED = new Set(['type', 'enum', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'properties', 'required', 'items']);
const TYPES = new Set(['string', 'integer', 'number', 'boolean', 'object', 'array']);

/** `nullable` is handled on its own because it is a keyword in 3.0 only. */
const isKnown = (key: string): boolean => ANNOTATIONS.has(key) || DERIVED.has(key) || key === 'nullable' || key.startsWith('x-');
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isScalar = (v: unknown): v is Scalar => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined);
const isNullSchema = (v: unknown): boolean => isObj(v) && v['type'] === 'null';

/** `anyOf: [X, {type:'null'}]` (either order) is the only anyOf shape that is derived from. */
function nullableMember(schema: Obj): Obj | undefined {
  const members = schema['anyOf'];
  if (!Array.isArray(members) || members.length !== 2) return undefined;
  const [first, second] = members as unknown[];
  if (isNullSchema(second) && isObj(first)) return first;
  if (isNullSchema(first) && isObj(second)) return second;
  return undefined;
}

function bound(
  schema: Obj,
  inclusive: 'minimum' | 'maximum',
  exclusive: 'exclusiveMinimum' | 'exclusiveMaximum',
): { value: number; exclusive: boolean } | undefined {
  const base = typeof schema[inclusive] === 'number' ? (schema[inclusive] as number) : undefined;
  const flag = schema[exclusive];
  if (typeof flag === 'number') {
    const tighter = base === undefined || (inclusive === 'minimum' ? flag >= base : flag <= base);
    return tighter ? { value: flag, exclusive: true } : { value: base, exclusive: false };
  }
  if (base === undefined) return undefined;
  return { value: base, exclusive: flag === true };
}

/** Accepts both the 3.0 (boolean) and 3.1 (numeric) exclusive-bound forms; `nullable` exists in 3.0 only. */
export function readConstraints(schema: unknown, dialect: SchemaDialect): Constraints {
  const out: Constraints = { nullable: false, unsupported: [] };
  if (!isObj(schema)) return out;
  if ('x-studio-circular' in schema) return { ...out, opaque: 'circular' };
  if ('x-studio-truncated' in schema) return { ...out, opaque: 'truncated' };

  let node = schema;
  const inner = nullableMember(schema);
  if (inner !== undefined) {
    node = inner;
    out.nullable = true;
  }
  for (const key of Object.keys(schema)) {
    if (key === 'anyOf' && inner !== undefined) continue;
    if (!isKnown(key)) out.unsupported.push(key);
  }
  if (inner !== undefined) {
    if ('x-studio-circular' in inner) return { ...out, opaque: 'circular' };
    if ('x-studio-truncated' in inner) return { ...out, opaque: 'truncated' };
    for (const key of Object.keys(inner)) if (!isKnown(key)) out.unsupported.push(key);
  }

  const type = node['type'];
  const types = (Array.isArray(type) ? type : type === undefined ? [] : [type]).filter((t): t is string => typeof t === 'string');
  if (types.includes('null')) out.nullable = true;
  const concrete = types.filter((t) => t !== 'null');
  const [only] = concrete;
  if (concrete.length === 1 && only !== undefined && TYPES.has(only)) out.type = only as NonNullable<Constraints['type']>;
  else if (concrete.length > 0) out.unsupported.push('type');
  if ('nullable' in node) {
    if (dialect === 'openapi-3.0') out.nullable = out.nullable || node['nullable'] === true;
    else out.unsupported.push('nullable');
  }

  if (Array.isArray(node['enum'])) {
    const values = node['enum'].filter((v) => v !== null);
    if (values.every(isScalar)) out.enum = values;
    else out.unsupported.push('enum');
  }
  const minLength = count(node['minLength']);
  const maxLength = count(node['maxLength']);
  if (minLength !== undefined) out.minLength = minLength;
  if (maxLength !== undefined) out.maxLength = maxLength;
  const minimum = bound(node, 'minimum', 'exclusiveMinimum');
  const maximum = bound(node, 'maximum', 'exclusiveMaximum');
  if (minimum !== undefined) out.minimum = minimum;
  if (maximum !== undefined) out.maximum = maximum;
  return out;
}

/** Whether `value` satisfies every derived constraint. Numeric and boolean strings are coerced to the declared type. */
export function satisfies(value: Scalar, c: Constraints): boolean {
  let v: Scalar = value;
  if ((c.type === 'integer' || c.type === 'number') && typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) v = Number(v);
  if (c.type === 'boolean' && (v === 'true' || v === 'false')) v = v === 'true';
  if (c.type === 'string' && typeof v !== 'string') return false;
  if (c.type === 'integer' && !(typeof v === 'number' && Number.isInteger(v))) return false;
  if (c.type === 'number' && !(typeof v === 'number' && Number.isFinite(v))) return false;
  if (c.type === 'boolean' && typeof v !== 'boolean') return false;
  if (c.enum !== undefined && !c.enum.some((e) => e === v || String(e) === String(v))) return false;
  if (typeof v === 'string') {
    if (c.minLength !== undefined && v.length < c.minLength) return false;
    if (c.maxLength !== undefined && v.length > c.maxLength) return false;
  }
  if (typeof v === 'number') {
    if (c.minimum !== undefined && (c.minimum.exclusive ? v <= c.minimum.value : v < c.minimum.value)) return false;
    if (c.maximum !== undefined && (c.maximum.exclusive ? v >= c.maximum.value : v > c.maximum.value)) return false;
  }
  return true;
}

const usable = (v: unknown): boolean => v !== undefined && v !== null;
const exampleValue = (v: unknown): unknown => (isObj(v) && 'value' in v ? v['value'] : v);

/** Precedence: param example, first param examples entry, schema example, schema examples[0], schema default, first non-null enum value. */
export function baselineValue(param: ParameterDefinition): { found: true; value: unknown; source: string } | { found: false } {
  if (usable(param.example)) return { found: true, value: param.example, source: 'example' };
  const first = param.examples === undefined ? undefined : Object.values(param.examples)[0];
  if (usable(exampleValue(first))) return { found: true, value: exampleValue(first), source: 'examples' };
  const schema = param.schema;
  if (isObj(schema)) {
    if (usable(schema['example'])) return { found: true, value: schema['example'], source: 'schema.example' };
    const examples = schema['examples'];
    if (Array.isArray(examples) && usable(examples[0])) return { found: true, value: examples[0], source: 'schema.examples' };
    if (usable(schema['default'])) return { found: true, value: schema['default'], source: 'schema.default' };
    const [firstEnum] = readConstraints(schema, 'openapi-3.1').enum ?? [];
    if (firstEnum !== undefined) return { found: true, value: firstEnum, source: 'schema.enum' };
  }
  return { found: false };
}
