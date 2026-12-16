/**
 * Fixed, trusted TypeScript text that opens every exported suite. It is never built from request data:
 * the only holes are the `__NAME__` placeholders below, and each is filled with `jsonData(...)` output.
 * It restates the studio's request and assertion rules (D-30) so a suite behaves like a W3 run.
 */
export const RUNTIME_PLACEHOLDERS = [
  'APPROVED_ENVIRONMENTS',
  'DEFAULT_ENVIRONMENT_ID',
  'AJV_OPTIONS',
  'AJV_NOOP_KEYWORDS',
  'REDACTED_KEYS',
  'MAX_RESPONSE_BYTES',
  'TIMEOUT_MS',
] as const;
export type RuntimePlaceholder = (typeof RUNTIME_PLACEHOLDERS)[number];

export const RUNTIME_TEMPLATE: string = String.raw`import { expect, request, test } from '@playwright/test';
import type { APIRequestContext, APIResponse } from '@playwright/test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { isDeepStrictEqual } from 'node:util';

type Method = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
interface ApprovedEnvironment {
  origin: string;
  allowedMethods: string[];
  verification: string;
}
type AssertionSpec =
  | { type: 'status'; expected: number }
  | { type: 'json-exists'; path: string }
  | { type: 'json-equals'; path: string; expected: unknown }
  | { type: 'schema'; schema: unknown }
  | { type: 'recorded-failure'; message: string };
interface CaseSpec {
  method: Method;
  pathAndQuery: string;
  auth: 'bearer' | 'none' | 'synthetic-invalid';
  headers: Record<string, string>;
  bodyJson?: string;
  assertions: AssertionSpec[];
}
interface Outcome {
  passed: boolean;
  message: string;
}
type Body = { kind: 'json'; value: unknown } | { kind: 'text' } | { kind: 'empty' } | { kind: 'binary' };
interface Received {
  status: number;
  body: Body;
}
type Resolved = { found: true; value: unknown } | { found: false; reason: 'invalid-pointer' | 'missing' };

// Approved targets, embedded when this file was generated. Pick one with STUDIO_ENVIRONMENT_ID.
const APPROVED_ENVIRONMENTS: Record<string, ApprovedEnvironment> = __APPROVED_ENVIRONMENTS__;
const DEFAULT_ENVIRONMENT_ID: string = __DEFAULT_ENVIRONMENT_ID__;
const AJV_OPTIONS: ConstructorParameters<typeof Ajv2020>[0] = __AJV_OPTIONS__;
const AJV_NOOP_KEYWORDS: string[] = __AJV_NOOP_KEYWORDS__;
const REDACTED_KEYS: string[] = __REDACTED_KEYS__;
const MAX_RESPONSE_BYTES: number = __MAX_RESPONSE_BYTES__;
const TIMEOUT_MS: number = __TIMEOUT_MS__;
const REDACTED = '[REDACTED]';
// Fixed and not a secret: it only proves the target rejects a bad credential.
const SYNTHETIC_AUTHORIZATION = 'Bearer ' + 'qtek-synthetic-invalid-export';
const MAX_PATH_SEGMENT = 40;
const MAX_MESSAGE = 300;

// Under @playwright/test every option of the user's Playwright config 'use' block that is missing here is copied into the new context
// (extraHTTPHeaders, httpCredentials, proxy, ignoreHTTPSErrors, storageState, clientCertificates, userAgent, baseURL).
// Naming each one keeps the context a clean, studio-only client. Failed calls would otherwise record the bearer token
// in traces, so tracing stays off.
test.use({ trace: 'off' });
type ContextOptions = NonNullable<Parameters<typeof request.newContext>[0]>;
// An explicit undefined still counts as 'named' for the runner, so the type admits it.
const CONTEXT_OPTIONS: { [K in keyof ContextOptions]?: ContextOptions[K] | undefined } = {
  baseURL: undefined,
  extraHTTPHeaders: {},
  httpCredentials: undefined,
  proxy: undefined,
  ignoreHTTPSErrors: false,
  storageState: { cookies: [], origins: [] },
  clientCertificates: [],
  userAgent: 'secure-ai-api-test-studio',
  maxRedirects: 0,
  failOnStatusCode: false,
  timeout: TIMEOUT_MS,
};

// Refusals and transport errors carry this prefix so a report can tell an error from a failed assertion.
function refuse(code: string, message: string): never {
  throw new Error('[studio:error] ' + code + ': ' + message);
}

function resolveTarget(method: string, pathAndQuery: string): URL {
  const id = process.env['STUDIO_ENVIRONMENT_ID'] ?? DEFAULT_ENVIRONMENT_ID;
  const environment = Object.hasOwn(APPROVED_ENVIRONMENTS, id) ? APPROVED_ENVIRONMENTS[id] : undefined;
  if (environment === undefined) refuse('DESTINATION_DENIED', 'Environment is not one of the approved environments');
  if (!environment.allowedMethods.includes(method)) refuse('DESTINATION_DENIED', 'Method ' + method + ' is not allowed on this environment');
  if (!pathAndQuery.startsWith('/') || pathAndQuery.startsWith('//')) refuse('DESTINATION_DENIED', 'Request path is not a plain path');
  const url = new URL(environment.origin + pathAndQuery);
  if (url.origin !== environment.origin) refuse('DESTINATION_DENIED', 'Final URL is not on the approved origin');
  return url;
}

function bearer(): string {
  const value = process.env['STUDIO_BEARER_TOKEN'];
  if (value === undefined || value === '') refuse('CREDENTIAL_UNAVAILABLE', 'This operation needs authentication: set STUDIO_BEARER_TOKEN');
  return value;
}

function redactText(text: string, secrets: string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret !== '') out = out.split(secret).join(REDACTED);
  }
  return out;
}

function redact(value: unknown, secrets: string[]): unknown {
  if (typeof value === 'string') return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redact(v, secrets));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      Object.defineProperty(out, redactText(key, secrets), {
        value: REDACTED_KEYS.includes(key.toLowerCase()) ? REDACTED : redact(v, secrets),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  return value;
}

function parseBody(raw: Buffer, contentType: string | undefined, secrets: string[]): Body {
  if (raw.length === 0) return { kind: 'empty' };
  const type = (contentType ?? '').toLowerCase();
  if (/json/.test(type)) {
    try {
      return { kind: 'json', value: redact(JSON.parse(raw.toString('utf8')), secrets) };
    } catch {
      return { kind: 'text' };
    }
  }
  if (type.startsWith('text/') || /xml|html/.test(type)) return { kind: 'text' };
  return { kind: 'binary' };
}

// RFC 6901 JSON Pointer. "" is the root. Own properties only.
function resolvePointer(doc: unknown, pointer: string): Resolved {
  if (pointer === '') return { found: true, value: doc };
  if (!pointer.startsWith('/') || /~(?![01])/.test(pointer)) return { found: false, reason: 'invalid-pointer' };
  let current: unknown = doc;
  for (const raw of pointer.slice(1).split('/')) {
    const token = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(token) || Number(token) >= current.length) return { found: false, reason: 'missing' };
      current = current[Number(token)];
    } else if (typeof current === 'object' && current !== null && Object.hasOwn(current, token)) {
      current = (current as Record<string, unknown>)[token];
    } else return { found: false, reason: 'missing' };
  }
  return { found: true, value: current };
}

function capPath(path: string): string {
  return path
    .split('/')
    .map((segment) => (segment.length > MAX_PATH_SEGMENT ? segment.slice(0, MAX_PATH_SEGMENT) + '…' : segment))
    .join('/');
}

function validateAgainstSchema(value: unknown, schema: unknown): Outcome {
  const ajv = new Ajv2020(AJV_OPTIONS);
  for (const keyword of AJV_NOOP_KEYWORDS) ajv.addKeyword(keyword);
  let validate;
  try {
    validate = ajv.compile(schema as object);
  } catch {
    return { passed: false, message: 'Schema not assertable (does not compile)' };
  }
  if (validate(value)) return { passed: true, message: 'Body matches the schema' };
  const listed = (validate.errors ?? []).slice(0, 5).map((e) => (e.instancePath === '' ? '/' : capPath(e.instancePath)) + ' ' + e.keyword);
  const message = 'Body does not match the schema: ' + listed.join('; ');
  return { passed: false, message: message.length > MAX_MESSAGE ? message.slice(0, MAX_MESSAGE) + '…' : message };
}

const show = (value: unknown): string => JSON.stringify(value) ?? 'undefined';

function evaluateOne(received: Received, assertion: AssertionSpec): Outcome {
  if (assertion.type === 'status') {
    const passed = received.status === assertion.expected;
    return { passed, message: passed ? 'Status is ' + assertion.expected : 'Expected status ' + assertion.expected + ', got ' + received.status };
  }
  if (received.body.kind !== 'json') return { passed: false, message: 'Response body is not JSON (' + received.body.kind + ')' };
  const body = received.body.value;
  if (assertion.type === 'recorded-failure') return { passed: false, message: assertion.message };
  if (assertion.type === 'schema') return validateAgainstSchema(body, assertion.schema);
  const found = resolvePointer(body, assertion.path);
  if (!found.found) {
    return found.reason === 'invalid-pointer'
      ? { passed: false, message: 'JSON pointer "' + assertion.path + '" is invalid' }
      : { passed: false, message: 'Nothing at JSON pointer "' + assertion.path + '"' };
  }
  if (assertion.type === 'json-exists') return { passed: true, message: 'Found a value at "' + assertion.path + '"' };
  const passed = isDeepStrictEqual(found.value, assertion.expected);
  return {
    passed,
    message: passed
      ? 'Value at "' + assertion.path + '" equals ' + show(assertion.expected)
      : 'Value at "' + assertion.path + '" differs from the expected ' + show(assertion.expected),
  };
}

function evaluate(received: Received, assertions: AssertionSpec[]): Outcome[] {
  return assertions.map((assertion) => {
    try {
      return evaluateOne(received, assertion);
    } catch {
      return { passed: false, message: 'Assertion could not be evaluated' };
    }
  });
}

async function send(ctx: APIRequestContext, spec: CaseSpec, url: URL, authorization: string | undefined): Promise<APIResponse> {
  const headers: Record<string, string> = { accept: 'application/json', 'accept-encoding': 'identity', 'user-agent': 'secure-ai-api-test-studio', ...spec.headers };
  if (authorization !== undefined) headers['authorization'] = authorization;
  if (spec.bodyJson !== undefined) headers['content-type'] = 'application/json';
  const init = {
    headers,
    maxRedirects: 0,
    failOnStatusCode: false,
    timeout: TIMEOUT_MS,
    ...(spec.bodyJson === undefined ? {} : { data: spec.bodyJson }),
  };
  switch (spec.method) {
    case 'GET':
      return ctx.get(url.href, init);
    case 'HEAD':
      return ctx.head(url.href, init);
    case 'POST':
      return ctx.post(url.href, init);
    case 'PUT':
      return ctx.put(url.href, init);
    case 'PATCH':
      return ctx.patch(url.href, init);
    case 'DELETE':
      return ctx.delete(url.href, init);
  }
}

async function runCase(spec: CaseSpec): Promise<void> {
  const url = resolveTarget(spec.method, spec.pathAndQuery);
  const token = spec.auth === 'bearer' ? bearer() : undefined;
  const authorization = spec.auth === 'synthetic-invalid' ? SYNTHETIC_AUTHORIZATION : token === undefined ? undefined : 'Bearer ' + token;
  const secrets = token === undefined ? [] : [token];
  const ctx = await request.newContext(CONTEXT_OPTIONS as ContextOptions);
  let outcomes: Outcome[];
  try {
    let response: APIResponse;
    let raw: Buffer | undefined;
    try {
      response = await send(ctx, spec, url, authorization);
      if (!(Number(response.headers()['content-length']) > MAX_RESPONSE_BYTES)) raw = await response.body();
    } catch (error) {
      // Only the error name: Playwright's call log can list request headers.
      return refuse('TRANSPORT', error instanceof Error ? error.name : 'Error');
    }
    if (raw === undefined || raw.length > MAX_RESPONSE_BYTES) refuse('RESPONSE_TOO_LARGE', 'Response is larger than ' + MAX_RESPONSE_BYTES + ' bytes');
    outcomes = evaluate({ status: response.status(), body: parseBody(raw, response.headers()['content-type'], secrets) }, spec.assertions);
  } finally {
    await ctx.dispose();
  }
  for (const outcome of outcomes) expect.soft(outcome.passed, outcome.message).toBe(true);
}
`;
