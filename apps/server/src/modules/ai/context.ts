import {
  AI_MAX_ASSERTION_MESSAGE,
  AI_MAX_CONTEXT_PARAMETERS,
  AI_MAX_CONTEXT_TEXT,
  AiContextSchema,
  type AiContext,
  type AiParameterContext,
  type ApiCollection,
  type ApiOperation,
  type TestRunDetail,
  type TestRunResult,
} from '@studio/contracts';

const MAX_ENUM_VALUES = 20;
const MAX_STATUS_CODES = 20;
const MAX_ASSERTIONS = 20;

/** Strips C0/C1 control characters and truncates. The text stays data: escaping is the renderer's job. */
export function contextText(text: string, max: number): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) continue;
    out += ch;
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? contextText(v, max) : undefined);

/** Key-by-key copy of the allowlisted keywords, each only when its `typeof` matches. Anything else is dropped. */
function constraintsOf(schema: unknown): AiParameterContext['constraints'] {
  if (!isObj(schema)) return {};
  const out: AiParameterContext['constraints'] = {};
  const type = text(schema['type'], 32);
  if (type !== undefined) out.type = type;
  if (Array.isArray(schema['enum'])) {
    const values = (schema['enum'] as unknown[])
      .flatMap((v): (string | number | boolean)[] => (typeof v === 'string' ? [contextText(v, 100)] : typeof v === 'number' || typeof v === 'boolean' ? [v] : []))
      .slice(0, MAX_ENUM_VALUES);
    out.enum = values;
  }
  for (const key of ['minimum', 'maximum', 'minLength', 'maxLength'] as const) {
    const value = num(schema[key]);
    if (value !== undefined) out[key] = value;
  }
  for (const key of ['exclusiveMinimum', 'exclusiveMaximum'] as const) {
    const value = schema[key];
    if (typeof value === 'boolean' || num(value) !== undefined) out[key] = value as number | boolean;
  }
  const format = text(schema['format'], 64);
  if (format !== undefined) out.format = format;
  const pattern = text(schema['pattern'], 200);
  if (pattern !== undefined) out.pattern = pattern;
  return out;
}

const summaryOf = (op: Pick<ApiOperation, 'summary'>): { summary?: string } =>
  op.summary === undefined ? {} : { summary: contextText(op.summary, AI_MAX_CONTEXT_TEXT) };

/** Header and cookie parameters, examples, defaults, descriptions, bodies, schemas and credentials never leave this function. */
export function buildCoverageContext(input: { collection: ApiCollection; operation: ApiOperation; environmentId: string }): AiContext {
  const { operation, environmentId } = input;
  const parameters = operation.parameters
    .flatMap((p) => (p.in === 'path' || p.in === 'query' ? [{ name: contextText(p.name, 128), in: p.in, required: p.required, constraints: constraintsOf(p.schema) }] : []))
    .slice(0, AI_MAX_CONTEXT_PARAMETERS);
  const documentedStatusCodes = Object.keys(operation.responses)
    .filter((code) => /^\d{3}$/.test(code))
    .map(Number)
    .sort((a, b) => a - b)
    .slice(0, MAX_STATUS_CODES);
  return AiContextSchema.parse({
    kind: 'coverage-suggestions',
    environmentId: contextText(environmentId, 128),
    operation: {
      operationId: contextText(operation.id, 256),
      method: operation.method,
      path: contextText(operation.path, 2048),
      ...summaryOf(operation),
      requiresAuth: operation.requiresAuth,
      hasRequestBody: operation.requestSchema !== undefined,
      parameters,
      documentedStatusCodes,
    },
  });
}

/** No evidence (URL, safe headers) and no result message: only the verdict facts and the assertion outcomes. */
export function buildFailureContext(input: { run: TestRunDetail; result: TestRunResult; operation: Pick<ApiOperation, 'method' | 'path' | 'summary'> }): AiContext {
  const { result, operation } = input;
  return AiContextSchema.parse({
    kind: 'failure-analysis',
    operation: { method: operation.method, path: contextText(operation.path, 2048), ...summaryOf(operation) },
    result: {
      testCaseId: contextText(result.testCaseId, 128),
      category: result.category,
      verdict: result.verdict,
      ...(result.statusCode === undefined ? {} : { statusCode: result.statusCode }),
      ...(result.errorCode === undefined ? {} : { errorClassification: result.errorCode }),
      ...(result.skipReason === undefined ? {} : { skipReason: result.skipReason }),
      intentionalFailure: result.intentionalFailure,
      assertions: result.assertionResults.slice(0, MAX_ASSERTIONS).map((a) => ({
        type: contextText(a.type, 32),
        passed: a.passed,
        ...(a.message === undefined ? {} : { message: contextText(a.message, AI_MAX_ASSERTION_MESSAGE) }),
      })),
    },
  });
}
