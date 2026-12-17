import {
  MAX_CASE_BODY_BYTES,
  MAX_JSON_EQUALS_EXPECTED_BYTES,
  MAX_VALIDATION_ISSUES,
  type ApiCollection,
  type ApiOperation,
  type Assertion,
  type TargetConfig,
  type TestCaseDraft,
  type TestCaseIssue,
  type TestCaseValidation,
} from '@studio/contracts';
import { checkSchemaAssertable, dialectFor } from '../assertions/json-schema.js';
import { isServerManagedHeader } from '../execution/request-plan.js';
import { REDACTED_KEY_NAMES } from '../security/redact.js';
import { readConstraints, satisfies } from '../test-design/constraints.js';

export interface ValidateInput {
  collection: ApiCollection | undefined;
  operationId: string;
  draft: Pick<TestCaseDraft, 'authIntent' | 'preconditions' | 'assertions'> & {
    request: TestCaseDraft['request'] & { operationId?: string };
  };
  registry: readonly TargetConfig[];
  isKnownCredentialRef: (ref: string) => boolean;
}

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const CREDENTIAL_REF = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PLACEHOLDER = /\{\{[^{}]+\}\}/;
const WHOLE_PLACEHOLDER = /^\{\{[^{}]+\}\}$/;
const SECRET_KEYS = new Set(REDACTED_KEY_NAMES);

/** Deepest nesting a client JSON value may have before the recursive helpers (schema checks, clones) run on it. */
export const MAX_JSON_DEPTH = 64;

/** Iterative, so it cannot overflow the stack itself. */
export function exceedsJsonDepth(value: unknown, max = MAX_JSON_DEPTH): boolean {
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length > 0) {
    const [v, depth] = stack.pop() as [unknown, number];
    if (typeof v !== 'object' || v === null) continue;
    if (depth >= max) return true;
    for (const child of Array.isArray(v) ? v : Object.values(v)) stack.push([child, depth + 1]);
  }
  return false;
}

const SEVERITY_ORDER: Record<TestCaseIssue['severity'], number> = { error: 0, unsafe: 1, prerequisite: 2, 'intentional-invalid': 3 };

const hasPlaceholder = (v: string): boolean => PLACEHOLDER.test(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function jsonLength(value: unknown): number | undefined {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : Buffer.byteLength(text);
  } catch {
    return undefined;
  }
}

function hasPlaceholderString(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return hasPlaceholder(value);
  if (depth > MAX_JSON_DEPTH) return false;
  if (Array.isArray(value)) return value.some((v) => hasPlaceholderString(v, depth + 1));
  if (isObj(value)) return Object.values(value).some((v) => hasPlaceholderString(v, depth + 1));
  return false;
}

function bodySecretCandidates(value: unknown, path = 'request.body', depth = 0): Array<[string, string, unknown]> {
  if (depth > MAX_JSON_DEPTH) return [];
  if (Array.isArray(value)) return value.flatMap((v, i) => bodySecretCandidates(v, `${path}.${i}`, depth + 1));
  if (!isObj(value)) return [];
  return Object.entries(value).flatMap(([k, v]): Array<[string, string, unknown]> => [[`${path}.${k}`, k, v], ...bodySecretCandidates(v, `${path}.${k}`, depth + 1)]);
}

function assertionProblem(a: Assertion): string | undefined {
  if (a.type === 'status') return Number.isInteger(a.expected) && a.expected >= 100 && a.expected <= 599 ? undefined : 'Status must be between 100 and 599';
  if (a.type === 'json-exists' || a.type === 'json-equals') {
    if ((a.path !== '' && !a.path.startsWith('/')) || /~[^01]|~$/.test(a.path)) return 'Path must be an RFC 6901 JSON pointer';
    if (a.type === 'json-equals') {
      const len = jsonLength(a.expected);
      if (len === undefined) return 'Expected value is not JSON-serialisable';
      if (len > MAX_JSON_EQUALS_EXPECTED_BYTES) return `Expected value is longer than ${MAX_JSON_EQUALS_EXPECTED_BYTES}`;
    }
  }
  return undefined;
}

/**
 * Pure and total. Classifies a test-case definition four ways: `error` and `unsafe` refuse a save, `intentional-invalid`
 * is a notice, `prerequisite` saves the case as a draft. It does not decide whether the case may run.
 */
export function validateTestCaseDefinition(input: ValidateInput): TestCaseValidation {
  const { collection, draft, registry } = input;
  const issues: TestCaseIssue[] = [];
  const add = (severity: TestCaseIssue['severity'], code: TestCaseIssue['code'], path: string, message: string): void => {
    issues.push({ severity, code, path, message });
  };
  const finish = (): TestCaseValidation => ({
    valid: !issues.some((i) => i.severity === 'error' || i.severity === 'unsafe'),
    draft: issues.some((i) => i.severity === 'prerequisite'),
    issues: [...issues].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]).slice(0, MAX_VALIDATION_ISSUES),
  });

  const operation: ApiOperation | undefined = collection?.operations.find((o) => o.id === input.operationId);
  if (collection === undefined || operation === undefined) {
    add('error', 'unknown-operation', 'operationId', 'Operation does not exist in the collection');
    return finish();
  }
  const req = draft.request;

  if (req.operationId !== undefined && req.operationId !== input.operationId) {
    add('error', 'operation-mismatch', 'request.operationId', 'The request targets a different operation than the case');
  }
  if (exceedsJsonDepth(req.body)) add('error', 'body-too-large', 'request.body', `Body is nested deeper than ${MAX_JSON_DEPTH} levels`);
  draft.assertions.forEach((a, i) => {
    if (exceedsJsonDepth(a)) add('error', 'invalid-assertion', `assertions.${i}`, `Assertion is nested deeper than ${MAX_JSON_DEPTH} levels`);
  });
  if (issues.some((i) => i.code === 'body-too-large' || (i.code === 'invalid-assertion' && i.message.includes('nested deeper')))) return finish();

  const environment = registry.find((t) => t.id === req.environmentId);
  if (environment === undefined) add('error', 'unknown-environment', 'request.environmentId', 'Environment is not in the registry');
  else if (environment.status !== 'enabled' || environment.origin === undefined) {
    add('prerequisite', 'environment-disabled', 'request.environmentId', 'Environment is disabled or has no origin');
  }

  const declared = (location: 'path' | 'query' | 'header') => operation.parameters.filter((p) => p.in === location);
  const supplied = { path: req.pathParams, query: req.queryParams, header: req.headers };
  const field = { path: 'pathParams', query: 'queryParams', header: 'headers' } as const;
  const dialect = dialectFor(collection.openapiVersion);

  for (const location of ['path', 'query', 'header'] as const) {
    const values = supplied[location];
    for (const p of declared(location)) {
      const key = Object.keys(values).find((k) => (location === 'header' ? k.toLowerCase() === p.name.toLowerCase() : k === p.name));
      const where = `request.${field[location]}.${p.name}`;
      if (key !== undefined && !p.serialization.supported) {
        add('error', 'unsupported-serialization', where, `Parameter ${p.name} uses an unsupported serialization (${p.serialization.style})`);
        continue;
      }
      if (key === undefined) {
        if (!p.required) continue;
        if (location === 'path') add('prerequisite', 'empty-path-value', where, 'Required path parameter has no value');
        else add('intentional-invalid', 'missing-required', where, 'Required parameter is missing');
        continue;
      }
      const value = values[key] as string;
      if (location === 'path' && value === '') add('prerequisite', 'empty-path-value', where, 'Required path parameter is empty');
      else if (value !== '' && !hasPlaceholder(value) && p.schema !== undefined && !satisfies(value, readConstraints(p.schema, dialect))) {
        add('intentional-invalid', 'violates-constraint', where, 'Value violates the documented constraints');
      }
    }
  }
  for (const location of ['path', 'query'] as const) {
    const known = new Set(declared(location).map((p) => p.name));
    for (const key of Object.keys(supplied[location])) {
      if (!known.has(key)) add('error', 'unknown-parameter', `request.${field[location]}.${key}`, 'Parameter is not declared by the operation');
    }
  }

  const queryKeyNames = collection.securitySchemes.flatMap((s) => (s.type === 'apiKey' && s.in === 'query' && s.paramName !== undefined ? [s.paramName] : []));
  for (const key of Object.keys(req.queryParams)) {
    if (queryKeyNames.includes(key)) add('unsafe', 'credential-in-request', `request.queryParams.${key}`, 'Credentials are injected by the server, not supplied in the query');
  }
  for (const [name, value] of Object.entries(req.headers)) {
    const where = `request.headers.${name}`;
    if (!HEADER_NAME.test(name)) add('error', 'invalid-header', where, 'Invalid header name');
    else if (/[\r\n\0]/.test(value)) add('error', 'invalid-header', where, 'Invalid header value');
    else if (isServerManagedHeader(name, collection)) add('unsafe', 'server-managed-header', where, 'Header is managed by the server');
  }

  const secretCandidates: Array<[string, string, unknown]> = [
    ...Object.entries(req.headers).map(([k, v]): [string, string, unknown] => [`request.headers.${k}`, k, v]),
    ...Object.entries(req.queryParams).map(([k, v]): [string, string, unknown] => [`request.queryParams.${k}`, k, v]),
    ...bodySecretCandidates(req.body),
  ];
  for (const [path, key, value] of secretCandidates) {
    if (!SECRET_KEYS.has(key.toLowerCase()) || value === undefined || value === null || value === '') continue;
    if (typeof value === 'string' && WHOLE_PLACEHOLDER.test(value)) continue;
    add('unsafe', 'secret-value', path, 'A secret-like field carries a literal value; use a placeholder or a credential reference');
  }

  if (req.body !== undefined) {
    const jsonMedia = Object.keys(operation.requestSchema?.content ?? {}).some((m) => /json/i.test(m));
    if (!jsonMedia) add('error', 'body-not-accepted', 'request.body', 'This operation does not accept a JSON body');
    else {
      const len = jsonLength(req.body);
      if (len === undefined || len > MAX_CASE_BODY_BYTES) add('error', 'body-too-large', 'request.body', `Body must be JSON of at most ${MAX_CASE_BODY_BYTES} bytes`);
    }
    if (hasPlaceholderString(req.body)) add('prerequisite', 'unresolved-variable', 'request.body', 'Body contains an unresolved variable');
  } else if (operation.requestSchema?.required === true && Object.keys(operation.requestSchema.content).some((m) => /json/i.test(m))) {
    add('intentional-invalid', 'missing-required', 'request.body', 'Required request body is missing');
  }

  for (const location of ['path', 'query', 'header'] as const) {
    for (const [k, v] of Object.entries(supplied[location])) {
      if (hasPlaceholder(v)) add('prerequisite', 'unresolved-variable', `request.${field[location]}.${k}`, 'Value contains an unresolved variable');
    }
  }

  draft.assertions.forEach((a, i) => {
    const where = `assertions.${i}`;
    const problem = assertionProblem(a);
    if (problem !== undefined) add('error', 'invalid-assertion', where, problem);
    if (a.type === 'schema') {
      const check = checkSchemaAssertable(a.schema, a.dialect ?? dialect);
      if (!check.ok) add('error', 'schema-not-assertable', where, check.message);
    }
  });
  if (draft.assertions.length === 0) add('prerequisite', 'no-assertions', 'assertions', 'The case has no assertions');

  const ref = req.credentialRef;
  if (ref !== undefined) {
    if (draft.authIntent === 'none' || draft.authIntent === 'synthetic-invalid') {
      add('unsafe', 'credential-with-no-auth-intent', 'request.credentialRef', 'A credential reference needs the configured auth intent');
    }
    if (!CREDENTIAL_REF.test(ref)) add('unsafe', 'invalid-credential-ref', 'request.credentialRef', 'Credential reference has an invalid format');
    else if (!input.isKnownCredentialRef(ref)) add('prerequisite', 'credential-ref-unknown', 'request.credentialRef', 'Credential reference is not known to the server');
  } else if (draft.authIntent === 'configured' && operation.requiresAuth) {
    add('prerequisite', 'credential-ref-missing', 'request.credentialRef', 'The operation requires auth and no credential reference is set');
  }

  draft.preconditions.forEach((p, i) => {
    if (!p.satisfied) add('prerequisite', 'precondition-unsatisfied', `preconditions.${i}`, `Precondition not satisfied: ${p.description}`);
  });

  return finish();
}
