import {
  MAX_CASES_PER_OPERATION,
  MAX_DESIGN_WARNINGS,
  PAIRWISE_MAX_FACTORS,
  PAIRWISE_MAX_VALUES,
  type ApiCollection,
  type ApiOperation,
  type ApiRequest,
  type Assertion,
  type BaselineData,
  type DesignWarning,
  type GenerateTestsResponse,
  type PairwiseReport,
  type SchemaDialect,
  type TargetConfig,
  type TestCase,
  type TestCategory,
} from '@studio/contracts';
import { createHash } from 'node:crypto';
import { checkSchemaAssertable, dialectFor } from '../assertions/json-schema.js';
import { baselineValue, readConstraints, satisfies, type Constraints } from './constraints.js';
import { boundaryMutations, negativeMutations, skippedPoints, type Mutation } from './mutations.js';
import { verifyPairCoverage } from './pair-coverage.js';
import { generatePairwise, type Factor } from './pairwise.js';
import type { SyntheticPairwiseFixture } from './synthetic-fixture.js';

export interface DesignInput {
  collection: ApiCollection;
  operation: ApiOperation;
  categories: readonly TestCategory[];
  environment: TargetConfig;
  syntheticPairwise: SyntheticPairwiseFixture;
  /** Approved values for required path, query and header slots the spec leaves unresolved. */
  baselineData?: BaselineData | undefined;
}

type Location = 'path' | 'query' | 'header';
type Obj = Record<string, unknown>;

interface Slot {
  location: Location | 'body';
  name: string;
  /** e.g. `query.page` or `body.name`. */
  path: string;
  constraints: Constraints;
  required: boolean;
}

interface Baseline {
  pathParams: Record<string, string>;
  queryParams: Record<string, string>;
  headers: Record<string, string>;
  body?: unknown;
  /** Review reasons by slot path (`body` for the body); a case drops the reasons of the inputs it changes. */
  reasons: Map<string, string>;
}

const CATEGORY_ORDER: readonly TestCategory[] = ['positive', 'negative', 'boundary', 'pairwise'];
const RECORD = { path: 'pathParams', query: 'queryParams', header: 'headers' } as const;
const AUTH_REASON = 'requires credentials; select one before running';

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isScalar = (v: unknown): v is string | number | boolean => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

function caseId(operationId: string, category: TestCategory, mutationKey: string): string {
  const digest = createHash('sha256').update(`${operationId}\u0000${category}\u0000${mutationKey}`).digest('hex');
  return `tc_${digest.slice(0, 16)}`;
}

class Warnings {
  private readonly seen = new Set<string>();
  private readonly list: DesignWarning[] = [];

  add(warning: DesignWarning): void {
    const key = [warning.code, warning.path ?? '', warning.caseId ?? '', warning.message].join('\u0000');
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push(warning);
  }

  result(): DesignWarning[] {
    if (this.list.length <= MAX_DESIGN_WARNINGS) return this.list;
    return [
      ...this.list.slice(0, MAX_DESIGN_WARNINGS),
      { code: 'warnings-truncated', message: `${this.list.length - MAX_DESIGN_WARNINGS} further warnings were dropped` },
    ];
  }
}

/** First JSON media type in sorted key order. */
function jsonMedia<T>(content: Record<string, T>): T | undefined {
  const key = Object.keys(content)
    .sort()
    .find((k) => /^application\/(.+\+)?json\b/i.test(k));
  return key === undefined ? undefined : content[key];
}

function bodyBaseline(operation: ApiOperation): { present: boolean; value?: unknown } {
  const media = operation.requestSchema === undefined ? undefined : jsonMedia(operation.requestSchema.content);
  if (media === undefined) return { present: false };
  const first = media.examples === undefined ? undefined : Object.values(media.examples)[0];
  const candidates: unknown[] = [media.example, isObj(first) && 'value' in first ? first['value'] : first];
  if (isObj(media.schema)) {
    const examples = media.schema['examples'];
    candidates.push(media.schema['example'], Array.isArray(examples) ? examples[0] : undefined, media.schema['default']);
  }
  const found = candidates.find((v) => v !== undefined && v !== null);
  return found === undefined ? { present: true } : { present: true, value: structuredClone(found) };
}

function bodyProperties(operation: ApiOperation): { schema: Obj; properties: Obj } | undefined {
  const media = operation.requestSchema === undefined ? undefined : jsonMedia(operation.requestSchema.content);
  const schema = media?.schema;
  if (!isObj(schema) || !isObj(schema['properties'])) return undefined;
  return { schema, properties: schema['properties'] };
}

/** Top-level properties of an object body schema, in sorted key order; none unless the baseline body is an object. */
function bodyPropertySlots(operation: ApiOperation, baselineBody: unknown, dialect: SchemaDialect): Slot[] {
  const found = bodyProperties(operation);
  if (found === undefined || !isObj(baselineBody)) return [];
  const required = Array.isArray(found.schema['required']) ? found.schema['required'] : [];
  return Object.keys(found.properties)
    .sort()
    .map((name) => ({
      location: 'body' as const,
      name,
      path: `body.${name}`,
      constraints: readConstraints(found.properties[name], dialect),
      required: required.includes(name),
    }));
}

function pairwiseValues(c: Constraints): string[] | undefined {
  if (c.enum !== undefined) {
    const values = [...new Set(c.enum.map(String))];
    return values.length >= 2 && values.length <= PAIRWISE_MAX_VALUES ? values : undefined;
  }
  return c.type === 'boolean' ? ['true', 'false'] : undefined;
}

/** Pure and deterministic: no I/O, no clock, no randomness. */
export function designTests(input: DesignInput): GenerateTestsResponse {
  const { collection, operation, environment } = input;
  const dialect = dialectFor(collection.openapiVersion);
  const categories = CATEGORY_ORDER.filter((c) => input.categories.includes(c));
  const wants = (c: TestCategory): boolean => categories.includes(c);
  const warnings = new Warnings();

  if (environment.status !== 'enabled' || environment.origin === undefined || !environment.allowedMethods.includes(operation.method)) {
    warnings.add({ code: 'environment-not-executable', message: `environment ${environment.id} cannot execute ${operation.method} requests today; cases are a preview` });
  }
  if (operation.requiresAuth) warnings.add({ code: 'requires-auth', message: `operation ${operation.id} ${AUTH_REASON}` });

  // Inputs and the positive baseline: only required inputs are set, nothing is invented.
  const slots: Slot[] = [];
  const baseline: Baseline = { pathParams: {}, queryParams: {}, headers: {}, reasons: new Map() };
  const usedBaseline = new Set<string>();
  for (const param of operation.parameters) {
    if (param.in === 'cookie' || !param.serialization.supported) {
      warnings.add({ code: 'unsupported-serialization', message: `parameter ${param.name} cannot be generated (unsupported serialization or location)`, path: `${param.in}.${param.name}` });
      if (param.required || param.in === 'path') baseline.reasons.set(`${param.in}.${param.name}`, `required ${param.in} parameter ${param.name} cannot be generated`);
      continue;
    }
    const location: Location = param.in;
    const slot: Slot = {
      location,
      name: param.name,
      path: `${location}.${param.name}`,
      constraints: readConstraints(param.schema, dialect),
      required: param.required || location === 'path',
    };
    slots.push(slot);
    if (!slot.required) continue;
    const found = baselineValue(param);
    if (!found.found || !isScalar(found.value)) {
      const supplied = input.baselineData?.[RECORD[location]]?.[param.name];
      if (supplied !== undefined) {
        baseline[RECORD[location]][param.name] = supplied;
        usedBaseline.add(slot.path);
        if (!satisfies(supplied, slot.constraints)) {
          baseline.reasons.set(slot.path, `the approved baseline value of ${slot.path} violates its own constraints`);
          warnings.add({ code: 'missing-value', message: `the approved baseline value of ${slot.path} violates its constraints`, path: slot.path });
        }
        continue;
      }
      baseline[RECORD[location]][param.name] = '';
      baseline.reasons.set(slot.path, `required ${slot.path} has no example, default or enum value`);
      warnings.add({ code: 'missing-value', message: `no example, default or enum value for required ${slot.path}`, path: slot.path });
    } else {
      baseline[RECORD[location]][param.name] = String(found.value);
      if (!satisfies(found.value, slot.constraints)) {
        baseline.reasons.set(slot.path, `the ${found.source} value of ${slot.path} violates its own constraints`);
        warnings.add({ code: 'missing-value', message: `the ${found.source} value of ${slot.path} violates its constraints`, path: slot.path });
      }
    }
  }

  // Supplied baseline values only fill unresolved required slots; anything else is ignored and reported.
  for (const [field, location] of [['pathParams', 'path'], ['queryParams', 'query'], ['headers', 'header']] as const) {
    for (const name of Object.keys(input.baselineData?.[field] ?? {}).sort()) {
      const path = `${location}.${name}`;
      if (usedBaseline.has(path)) continue;
      const slot = slots.find((s) => s.path === path);
      const why = slot === undefined ? 'no such supported parameter is declared' : slot.required ? 'the spec already documents a value' : 'the parameter is not required';
      warnings.add({ code: 'missing-value', message: `baseline data for ${path} ignored: ${why}`, path });
    }
  }

  const body = bodyBaseline(operation);
  if (body.present && body.value !== undefined) baseline.body = body.value;
  else if (operation.requestSchema?.required === true && Object.keys(operation.requestSchema.content).length > 0) {
    baseline.reasons.set('body', 'required request body has no example or default value');
  }
  const bodySlots = bodyPropertySlots(operation, baseline.body, dialect);
  if (operation.requestSchema !== undefined && Object.keys(operation.requestSchema.content).length > 0) {
    warnings.add({
      code: 'body-not-mutated',
      message:
        bodySlots.length > 0
          ? 'only top-level request body properties are mutated in W2; nested properties are not'
          : body.present
            ? 'request body properties are not mutated in W2; cases carry the baseline body only'
            : 'request body media types are not supported in W2; no body is generated',
      path: 'body',
    });
  }

  // Expectations: a status is asserted only where the spec documents exactly one candidate.
  const codes = Object.keys(operation.responses)
    .filter((k) => /^[1-5]\d\d$/.test(k))
    .sort();
  const schemaAssertion = (code: string): Assertion | undefined => {
    const media = jsonMedia(operation.responses[code]?.content ?? {});
    if (media?.schema === undefined) return undefined;
    const check = checkSchemaAssertable(media.schema, dialect);
    if (check.ok) return { type: 'schema', schema: media.schema, dialect };
    warnings.add({ code: 'no-schema-assertion', message: `${check.message}; the ${code} response of ${operation.id} gets a status assertion only`, path: `responses.${code}` });
    return undefined;
  };
  const expectation = (valid: boolean, unverifiedBy: readonly string[]): { assertions: Assertion[]; source: string; reason?: string } => {
    if (valid && unverifiedBy.length > 0) {
      const what = `validity cannot be confirmed: ${unverifiedBy.join(', ')} not evaluated`;
      return { assertions: [], source: `no status asserted (${what})`, reason: `${what}; nothing is asserted` };
    }
    const candidates = valid ? codes.filter((c) => c.startsWith('2')) : codes.filter((c) => c === '400' || c === '422');
    const [code] = candidates;
    if (candidates.length !== 1 || code === undefined) {
      const what = valid ? 'no single documented 2xx status' : candidates.length === 0 ? 'no documented 400 or 422 status' : 'both 400 and 422 are documented';
      return { assertions: [], source: `no status asserted (${what})`, reason: `${what}; nothing is asserted` };
    }
    const assertions: Assertion[] = [{ type: 'status', expected: Number(code) }];
    const schema = schemaAssertion(code);
    if (schema !== undefined) assertions.push(schema);
    return { assertions, source: `spec documents ${code} for ${operation.id}` };
  };

  const cases: TestCase[] = [];
  const ids = new Set<string>();
  const reviewReasons = new Map<string, string[]>();
  const build = (
    category: TestCategory,
    mutationKey: string,
    changed: readonly string[],
    apply: (request: ApiRequest) => void,
    valid: boolean,
    describe: string,
    unverifiedBy: readonly string[] = [],
  ): string | undefined => {
    const id = caseId(operation.id, category, mutationKey);
    if (ids.has(id)) return undefined;
    ids.add(id);
    const request: ApiRequest = {
      operationId: operation.id,
      environmentId: environment.id,
      pathParams: { ...baseline.pathParams },
      queryParams: { ...baseline.queryParams },
      headers: { ...baseline.headers },
      ...(baseline.body === undefined ? {} : { body: structuredClone(baseline.body) }),
    };
    apply(request);
    const expected = expectation(valid, unverifiedBy);
    const reasons = [...baseline.reasons].filter(([key]) => !changed.includes(key)).map(([, reason]) => reason);
    if (expected.reason !== undefined) reasons.push(expected.reason);
    if (operation.requiresAuth) reasons.push(AUTH_REASON);
    const fromSpec = category === 'positive' || category === 'pairwise';
    const rationale = [describe, expected.source, fromSpec ? 'values from example/default/enum' : undefined, fromSpec && usedBaseline.size > 0 ? 'values from approved baseline data' : undefined, ...reasons.map((r) => `needs review: ${r}`)]
      .filter((p): p is string => p !== undefined)
      .join('; ');
    reviewReasons.set(id, reasons);
    cases.push({ id, operationId: operation.id, category, request, assertions: expected.assertions, requiresReview: reasons.length > 0, rationale });
    return id;
  };
  const applyMutation = (m: Mutation) => (request: ApiRequest): void => {
    if (m.location === 'body') {
      const current = request.body;
      if (!isObj(current)) return;
      request.body = m.value === undefined ? Object.fromEntries(Object.entries(current).filter(([name]) => name !== m.name)) : { ...current, [m.name]: m.value };
      return;
    }
    const field = RECORD[m.location];
    if (m.value === undefined) request[field] = Object.fromEntries(Object.entries(request[field]).filter(([name]) => name !== m.name));
    else request[field] = { ...request[field], [m.name]: String(m.value) };
  };

  if (wants('positive')) build('positive', 'baseline', [], () => undefined, true, 'positive baseline: required inputs only');

  if (wants('negative') || wants('boundary')) {
    for (const slot of [...slots, ...bodySlots]) {
      const c = slot.constraints;
      if (c.opaque !== undefined) {
        warnings.add({ code: 'unsupported-keyword', message: `schema of ${slot.path} is ${c.opaque}; nothing is derived from it`, path: `${slot.path}:${c.opaque}` });
        continue;
      }
      for (const keyword of c.unsupported) {
        warnings.add({ code: 'unsupported-keyword', message: `keyword ${keyword} on ${slot.path} is not used to derive cases`, path: `${slot.path}:${keyword}` });
      }
      const target = { location: slot.location, name: slot.name, required: slot.required } as const;
      const negatives = negativeMutations(target, c);
      const boundaries = boundaryMutations(target, c);
      if (negatives.length === 0 && boundaries.length === 0) {
        warnings.add({ code: 'missing-constraint', message: `no documented constraint on ${slot.path}: no negative/boundary cases`, path: slot.path });
      }
      for (const why of skippedPoints(target, c)) {
        warnings.add({ code: 'missing-constraint', message: `bound on ${slot.path} derives no case: ${why}`, path: slot.path });
      }
      if (c.enum !== undefined && !negatives.some((m) => m.key.includes(':enum='))) {
        warnings.add({ code: 'missing-constraint', message: `no value outside the enum of ${slot.path} satisfies its length bounds`, path: slot.path });
      }
      if (c.type === 'number' && (c.minimum?.exclusive === true || c.maximum?.exclusive === true)) {
        warnings.add({ code: 'missing-constraint', message: `exclusive bound on number ${slot.path}: no inside step is defined, only the bound itself is generated`, path: slot.path });
      }
      if (wants('negative')) for (const m of negatives) build('negative', m.key, [slot.path], applyMutation(m), false, m.describe);
      if (wants('boundary')) {
        for (const m of boundaries) build('boundary', m.key, [slot.path], applyMutation(m), m.valid, m.describe, m.valid ? c.unsupported : []);
      }
    }
  }

  let pairwise: PairwiseReport | undefined;
  /** Rows of the documented pairwise report by the id of the case that carries them. */
  const documentedRows = new Map<string, string[]>();
  let documented: { label: string; factors: { name: string; values: string[] }[] } | undefined;
  if (wants('pairwise')) {
    const eligible = slots.flatMap((slot) => {
      const values = slot.constraints.opaque === undefined ? pairwiseValues(slot.constraints) : undefined;
      return values === undefined ? [] : [{ slot, factor: { name: slot.path, values } satisfies Factor }];
    });
    if (eligible.length >= 2) {
      const used = eligible.slice(0, PAIRWISE_MAX_FACTORS);
      if (eligible.length > used.length) {
        warnings.add({ code: 'pairwise-factors-capped', message: `${eligible.length} documented factors; only the first ${PAIRWISE_MAX_FACTORS} are combined` });
      }
      const factors = used.map((u) => u.factor);
      documented = { label: `Documented enum/boolean parameters of ${operation.id}`, factors };
      const rows = generatePairwise(factors);
      for (const row of rows) {
        const pairs = used.map((u, i) => [u.slot, row[i] ?? ''] as const);
        const key = `pairwise:${pairs.map(([s, v]) => `${s.path}=${v}`).join('&')}`;
        const id = build('pairwise', key, used.map((u) => u.slot.path), (request) => {
          for (const [slot, value] of pairs) if (slot.location !== 'body') request[RECORD[slot.location]][slot.name] = value;
        }, true, `pairwise row ${pairs.map(([s, v]) => `${s.name}=${v}`).join(', ')}`);
        if (id !== undefined) documentedRows.set(id, row);
      }
    } else {
      const { factors, label } = input.syntheticPairwise;
      const rows = generatePairwise(factors);
      warnings.add({
        code: 'synthetic-pairwise',
        message: `operation ${operation.id} has ${eligible.length} bounded documented factors; showing labelled synthetic fixture, not a Charge schema`,
      });
      pairwise = { source: 'synthetic-fixture', label, factors, rows, ...verifyPairCoverage(factors, rows) };
    }
  }

  const truncated = cases.length > MAX_CASES_PER_OPERATION;
  const kept = cases.slice(0, MAX_CASES_PER_OPERATION);
  if (truncated) warnings.add({ code: 'case-cap', message: `generated ${kept.length} of ${cases.length} cases (cap ${MAX_CASES_PER_OPERATION})` });
  if (documented !== undefined) {
    // Coverage is claimed only for the rows that are delivered as cases.
    const keptRows = kept.flatMap((c) => {
      const row = documentedRows.get(c.id);
      return row === undefined ? [] : [row];
    });
    pairwise = { source: 'documented', ...documented, rows: keptRows, ...verifyPairCoverage(documented.factors, keptRows) };
  }
  for (const c of kept) {
    const reasons = reviewReasons.get(c.id) ?? [];
    if (reasons.length > 0) warnings.add({ code: 'requires-review', message: reasons.join('; '), caseId: c.id });
  }

  return {
    collectionId: collection.id,
    operationId: operation.id,
    environmentId: environment.id,
    dataClass: collection.provenance.dataClass,
    cases: kept,
    warnings: warnings.result(),
    ...(pairwise === undefined ? {} : { pairwise }),
    truncated,
  };
}
