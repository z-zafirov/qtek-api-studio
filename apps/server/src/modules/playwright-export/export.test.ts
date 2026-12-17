import type { ApiCollection, ApiOperation, Assertion, AuthIntent, ExecutionResult, StoredTestCase, TargetConfig, TestCase, TestCaseRef } from '@studio/contracts';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runGeneratedSuite, type HarnessResult } from '../../test-utils/playwright-export-harness.js';
import { AppError } from '../../http/errors.js';
import { runAssertions } from '../assertions/index.js';
import { buildTargetUrl } from '../execution/request-plan.js';
import { createRequestExecutor } from '../execution/index.js';
import { createInMemoryCredentialStore } from '../security/credentials.js';
import type { AuthManager } from '../security/auth-manager.js';
import { createAuthorizationPolicy } from '../security/authorization-policy.js';
import { buildExecutionRegistry } from '../security/targets.js';
import type { PreparedCase, PreparedRun } from '../test-runs/prepare.js';
import { approvedEnvironments, exportStored, type ExportAuthDeps, type StoredExportSource } from './index.js';
import { planCases, type CasePlan } from './plan.js';
import { renderSuite } from './render.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');
const MARK = 'ZZHOSTILEZZ';
const HOSTILE = `${MARK}"'\`\${process.exit(1)}\n\u2028*/</script>`;
const token = ['tok', 'en-', 'abc', '123'].join('');

let server: Server;
let origin = '';
let hits: { url: string; method: string; headers: IncomingMessage['headers']; body: string }[] = [];
let handler: (req: IncomingMessage, res: ServerResponse) => void;
const jsonReply = (body: string, status = 200, type = 'application/json') => (_req: IncomingMessage, res: ServerResponse): void => {
  res.statusCode = status;
  res.setHeader('content-type', type);
  res.end(body);
};

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      hits.push({ url: req.url ?? '', method: req.method ?? '', headers: req.headers, body });
      handler(req, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => {
  hits = [];
  handler = jsonReply('{"ok":true}');
});

const target = (over: Partial<TargetConfig> = {}): TargetConfig => ({
  id: 'test',
  label: 'Test',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin,
  allowedMethods: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowPrivateNetwork: true,
  ...over,
});
const op = (over: Partial<ApiOperation> = {}): ApiOperation => ({
  id: 'op1',
  method: 'GET',
  path: '/r',
  tags: [],
  deprecated: false,
  security: [],
  requiresAuth: false,
  securitySource: 'none',
  authOptional: false,
  parameters: [],
  responses: {},
  ...over,
});
const param = (name: string, location: 'path' | 'query' | 'header', supported = true): ApiOperation['parameters'][number] => ({
  name,
  in: location,
  required: false,
  deprecated: false,
  serialization: { style: 'form', explode: true, supported },
});
const collection = { id: 'col_test', securitySchemes: [] } as unknown as ApiCollection;
let counter = 0;
const item = (
  operation: ApiOperation,
  assertions: Assertion[],
  request: Partial<TestCase['request']> = {},
  extra: { reviewed?: boolean; requiresReview?: boolean; intentionalFailure?: boolean } = {},
): PreparedCase => {
  counter += 1;
  const testCase: TestCase = {
    id: `tc_${counter.toString(16).padStart(16, '0')}`,
    operationId: operation.id,
    category: 'positive',
    request: { operationId: operation.id, environmentId: 'test', pathParams: {}, queryParams: {}, headers: {}, ...request },
    assertions,
    requiresReview: extra.requiresReview ?? false,
    rationale: 'r',
  };
  return { testCase, reviewed: extra.reviewed ?? false, intentionalFailure: extra.intentionalFailure ?? false, operation };
};
const status = (expected = 200): Assertion => ({ type: 'status', expected });

const approvedFor = (registry: readonly TargetConfig[]) => Object.fromEntries(approvedEnvironments(registry).map(({ id, ...rest }) => [id, rest]));
function build(items: PreparedCase[], registry: readonly TargetConfig[] = [target()]) {
  const environment = registry[0] as TargetConfig;
  const prepared: PreparedRun = { collection, environment, items };
  const { cases, warnings } = planCases(prepared, registry);
  const source = renderSuite({
    header: { environmentId: environment.id, verification: environment.verification },
    runtime: { approved: approvedFor(registry), defaultEnvironmentId: environment.id },
    cases,
  });
  return { cases, warnings, source };
}
const run = (source: string, env: Record<string, string> = {}): Promise<HarnessResult[]> => runGeneratedSuite(source, { STUDIO_ENVIRONMENT_ID: 'test', ...env });
const runOne = async (items: PreparedCase[], env: Record<string, string> = {}): Promise<HarnessResult> => {
  const { source } = build(items);
  return (await run(source, env))[0] as HarnessResult;
};

const escapePointer = (key: string): string => key.replaceAll('~', '~0').replaceAll('/', '~1');

const hostileOp = op({
  id: `op-${HOSTILE}`,
  path: `/h${MARK}"'\`*/</script>/{p}`,
  method: 'POST',
  parameters: [param('p', 'path'), param('q', 'query'), param('x-h', 'header')],
  requestSchema: { required: false, content: { 'application/json': {} } },
});
const hostileSchema = { type: 'object', required: [HOSTILE], properties: { [HOSTILE]: { type: 'string', enum: [HOSTILE] } } };
const hostileItem = (): PreparedCase =>
  item(
    hostileOp,
    [
      status(),
      { type: 'json-exists', path: `/${escapePointer(HOSTILE)}` },
      { type: 'json-equals', path: `/${escapePointer(HOSTILE)}`, expected: HOSTILE },
      { type: 'schema', schema: hostileSchema, dialect: 'openapi-3.1' },
    ],
    { pathParams: { p: HOSTILE }, queryParams: { q: HOSTILE }, headers: { 'x-h': `a"'\`\${x}${MARK}` }, body: { [HOSTILE]: HOSTILE } },
  );

describe('injection safety', () => {
  it('hostile spec values reach the server byte-exact as data, and every assertion passes', async () => {
    handler = jsonReply(JSON.stringify({ [HOSTILE]: HOSTILE }));
    const result = await runOne([hostileItem()]);
    expect(result).toMatchObject({ verdict: 'passed' });
    expect(hits).toHaveLength(1);
    const hit = hits[0] as (typeof hits)[number];
    expect(decodeURIComponent(hit.url.split('?')[0]?.split('/').at(-1) ?? '')).toBe(HOSTILE);
    expect(new URLSearchParams(hit.url.split('?')[1]).get('q')).toBe(HOSTILE);
    expect(hit.headers['x-h']).toBe(`a"'\`\${x}${MARK}`);
    expect(hit.body).toBe(JSON.stringify({ [HOSTILE]: HOSTILE }));
  });

  it('hostile text appears only inside string literals and comments are sanitized', () => {
    const { source } = build([hostileItem()]);
    const scanner = ts.createScanner(ts.ScriptTarget.ES2022, false, ts.LanguageVariant.Standard, source);
    const outside: string[] = [];
    const identifiers: string[] = [];
    for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
      if (kind === ts.SyntaxKind.StringLiteral) continue;
      const text = scanner.getTokenText();
      if (kind === ts.SyntaxKind.SingleLineCommentTrivia) {
        // A comment may carry untrusted text only after `safeComment`: a small alphabet, no quotes, backticks or `*/`.
        if (text.includes(MARK)) expect(text).toMatch(/^\/\/ [A-Za-z0-9 _.:/{}-]*$/);
        continue;
      }
      outside.push(text);
      if (kind === ts.SyntaxKind.Identifier) identifiers.push(text);
    }
    expect(outside.join('\n')).not.toContain(MARK);
    expect(outside.join('\n')).not.toContain('process.exit');
    const benign = build([item(hostileOp, [status()], { pathParams: { p: 'a' } })]).source;
    const benignScanner = ts.createScanner(ts.ScriptTarget.ES2022, true, ts.LanguageVariant.Standard, benign);
    const benignIdentifiers = new Set<string>();
    for (let kind = benignScanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = benignScanner.scan()) {
      if (kind === ts.SyntaxKind.Identifier) benignIdentifiers.add(benignScanner.getTokenText());
    }
    expect(new Set(identifiers)).toEqual(benignIdentifiers);
  });

  it('a hand-built plan with hostile assertion values gives the same outcomes as runAssertions', async () => {
    const assertions: Assertion[] = [
      { type: 'json-exists', path: `/${escapePointer(HOSTILE)}` },
      { type: 'json-equals', path: `/${escapePointer(HOSTILE)}`, expected: HOSTILE },
      { type: 'json-equals', path: `/${escapePointer(HOSTILE)}`, expected: `${HOSTILE}!` },
    ];
    const body = JSON.stringify({ [HOSTILE]: HOSTILE });
    handler = jsonReply(body);
    const result = await runOne([item(op(), assertions)]);
    const expected = runAssertions(response(200, body), assertions);
    expect(result.outcomes).toEqual(expected.map(({ passed, message }) => ({ passed, message })));
  });
});

function response(statusCode: number, body: string, contentType: string | null = 'application/json'): Extract<ExecutionResult, { outcome: 'response' }> {
  const kind = body === '' ? { kind: 'empty' as const } : /json/.test(contentType ?? '') ? { kind: 'json' as const, value: JSON.parse(body) as unknown } : { kind: 'text' as const, value: body };
  return {
    outcome: 'response',
    request: { method: 'GET', pathTemplate: '/r', url: `${origin}/r`, environmentId: 'test', pathParams: {}, queryParams: {}, headers: {} },
    statusCode,
    statusText: '',
    durationMs: 0,
    contentType,
    safeHeaders: {},
    body: kind,
  };
}

describe('generated source', () => {
  it('type-checks under the root tsconfig (zero diagnostics)', { timeout: 60_000 }, () => {
    const { source } = build([
      item(op(), [status(), { type: 'json-exists', path: '/a' }, { type: 'schema', schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, dialect: 'openapi-3.0' }]),
      item(op({ method: 'POST', id: 'p' }), [status()], { body: { a: 1 } }),
      // Hostile text in every field, a skipped case, a blocked case and a recorded failure: the generated source must still type-check.
      hostileItem(),
      item(op({ id: 'unreviewed' }), [status()], {}, { requiresReview: true }),
      item(op({ id: 'blocked', method: 'OPTIONS' }), [status()]),
      item(op({ id: 'recorded' }), [status(), { type: 'schema', schema: {}, dialect: 'openapi-3.0' }]),
    ]);
    const virtual = join(repoRoot, '.generated', 'tsc-check', 'generated.spec.ts');
    const config = ts.parseJsonConfigFileContent(ts.readConfigFile(join(repoRoot, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, repoRoot);
    const host = ts.createCompilerHost(config.options);
    const original = { getSourceFile: host.getSourceFile.bind(host), fileExists: host.fileExists.bind(host), readFile: host.readFile.bind(host) };
    host.fileExists = (f) => f === virtual || original.fileExists(f);
    host.readFile = (f) => (f === virtual ? source : original.readFile(f));
    host.getSourceFile = (f, ...rest) => (f === virtual ? ts.createSourceFile(f, source, config.options.target ?? ts.ScriptTarget.ES2022, true) : original.getSourceFile(f, ...rest));
    const program = ts.createProgram([virtual], config.options, host);
    const diagnostics = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(diagnostics).toEqual([]);
  });

  it('uses maxRedirects: 0 on its own context and on every request call, and never the request fixture', () => {
    const { source } = build([item(op(), [status()])]);
    const file = ts.createSourceFile('g.spec.ts', source, ts.ScriptTarget.ES2022, true);
    const calls: ts.CallExpression[] = [];
    const objectsWithRedirects: ts.ObjectLiteralExpression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) calls.push(node);
      if (ts.isObjectLiteralExpression(node)) {
        const prop = node.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'maxRedirects');
        if (prop !== undefined) objectsWithRedirects.push(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    for (const object of objectsWithRedirects) {
      const prop = object.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'maxRedirects') as ts.PropertyAssignment;
      expect(prop.initializer.getText()).toBe('0');
    }
    const named = (name: string) => calls.filter((c) => ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === name);
    const newContext = named('newContext');
    expect(newContext).toHaveLength(1);
    expect(newContext[0]?.arguments[0]?.getText()).toBe('CONTEXT_OPTIONS as ContextOptions');
    const contextOptions = file.statements
      .filter(ts.isVariableStatement)
      .flatMap((s) => s.declarationList.declarations)
      .find((d) => d.name.getText() === 'CONTEXT_OPTIONS')?.initializer;
    expect(contextOptions).toBeDefined();
    expect(objectsWithRedirects).toContain(contextOptions);
    const methods = ['get', 'head', 'post', 'put', 'patch', 'delete'].flatMap(named);
    expect(methods).toHaveLength(6);
    for (const call of methods) {
      expect(call.expression.getText().startsWith('ctx.')).toBe(true);
      expect(call.arguments[1]?.getText()).toBe('init');
    }
    expect(objectsWithRedirects).toHaveLength(2);
    const tests = calls.filter((c) => c.expression.getText() === 'test');
    expect(tests.length).toBeGreaterThan(0);
    for (const call of tests) expect((call.arguments[1] as ts.ArrowFunction).parameters).toHaveLength(0);
  });

  it('names every option a user Playwright config could inject into the request context, and turns tracing off', () => {
    const { source } = build([item(op(), [status()])]);
    const file = ts.createSourceFile('g.spec.ts', source, ts.ScriptTarget.ES2022, true);
    const declared = file.statements
      .filter(ts.isVariableStatement)
      .flatMap((s) => s.declarationList.declarations)
      .find((d) => d.name.getText() === 'CONTEXT_OPTIONS')?.initializer as ts.ObjectLiteralExpression;
    const keys = declared.properties.map((p) => p.name?.getText());
    for (const key of ['baseURL', 'extraHTTPHeaders', 'httpCredentials', 'proxy', 'ignoreHTTPSErrors', 'storageState', 'clientCertificates', 'userAgent']) {
      expect(keys).toContain(key);
    }
    expect(source).toContain("test.use({ trace: 'off' });");
  });

  it('is identical for the same input', () => {
    const items = [item(op(), [status()])];
    expect(build(items).source).toBe(build(items).source);
  });
});

describe('targets and refusals', () => {
  it('does not follow redirects: a 302 is the response and the landing page gets no hit', async () => {
    handler = (_req, res) => {
      res.statusCode = 302;
      res.setHeader('location', '/landing');
      res.end();
    };
    expect(await runOne([item(op(), [status(302)])])).toMatchObject({ verdict: 'passed' });
    expect(hits.map((h) => h.url)).toEqual(['/r']);
  });

  it('refuses an environment that is not approved, before any request', async () => {
    const result = await runOne([item(op(), [status()])], { STUDIO_ENVIRONMENT_ID: 'evil' });
    expect(result.verdict).toBe('error');
    expect(result.messages[0]).toMatch(/^\[studio:error\] DESTINATION_DENIED/);
    expect(hits).toHaveLength(0);
    const proto = await runOne([item(op(), [status()])], { STUDIO_ENVIRONMENT_ID: '__proto__' });
    expect(proto.messages[0]).toMatch(/DESTINATION_DENIED/);
  });

  it('refuses a method the selected environment does not allow', async () => {
    const readOnly = target({ id: 'ro', allowedMethods: ['GET'] });
    const { source } = build([item(op({ method: 'POST' }), [status()])], [target(), readOnly]);
    const [result] = await run(source, { STUDIO_ENVIRONMENT_ID: 'ro' });
    expect(result?.messages[0]).toMatch(/DESTINATION_DENIED: Method POST is not allowed/);
    expect(hits).toHaveLength(0);
  });

  it.each(['//evil.test/x', '@evil.test/x', 'x', '.evil.test/'])('refuses the path %s that would leave the approved origin', async (pathAndQuery) => {
    const plan: CasePlan = {
      caseId: 'tc_0000000000000001',
      operationId: 'op1',
      title: 'escape',
      method: 'GET',
      pathTemplate: '/r',
      status: 'exported',
      message: '',
      intentionalFailure: false,
      requiresAuth: false,
      assertions: [{ type: 'status', mode: 'checked' }],
      spec: { method: 'GET', pathAndQuery, auth: 'none', headers: {}, assertions: [{ type: 'status', expected: 200 }] },
    };
    const source = renderSuite({ header: { environmentId: 'test', verification: 'synthetic-fallback' }, runtime: { approved: approvedFor([target()]), defaultEnvironmentId: 'test' }, cases: [plan] });
    const [result] = await run(source);
    expect(result?.messages[0]).toMatch(/^\[studio:error\] DESTINATION_DENIED/);
    expect(hits).toHaveLength(0);
  });

  it('embeds only enabled environments with an origin; charge-demo appears only with its flag', () => {
    const off = approvedEnvironments(buildExecutionRegistry({ chargeDemoEnabled: false })).map((e) => e.id);
    const on = approvedEnvironments(buildExecutionRegistry({ chargeDemoEnabled: true })).map((e) => e.id);
    expect(off).toEqual(['charge-fallback']);
    expect(on).toEqual(['charge-fallback', 'charge-demo']);
    const { source } = build([item(op(), [status()])], buildExecutionRegistry({ chargeDemoEnabled: false }));
    expect(source).not.toContain('qacraft-charge');
    expect(source).not.toContain('charge-demo');
  });
});

describe('request fidelity', () => {
  it('sends the path and query exactly as the executor builds them', async () => {
    const operation = op({ path: '/e/{id}', parameters: [param('id', 'path'), param('b c', 'query'), param('a', 'query')] });
    for (const id of ['a b/c?d', 'é', '+~', "x'(*)"]) {
      hits = [];
      const request = { pathParams: { id }, queryParams: { 'b c': '~ +é', a: 'a b' } };
      const expected = buildTargetUrl({ operation, environment: target(), registry: [target()], ...request });
      expect(await runOne([item(operation, [status()], request)])).toMatchObject({ verdict: 'passed' });
      expect(hits[0]?.url).toBe(expected.pathname + expected.search);
    }
  });

  it('sends a JSON body byte-for-byte, lowercased user headers, and the studio defaults', async () => {
    const operation = op({ method: 'POST', parameters: [param('X-Trace', 'header')], requestSchema: { required: true, content: { 'application/json': {} } } });
    const body = { b: [1, 'é'], a: null };
    await runOne([item(operation, [status()], { headers: { 'X-Trace': 't1' }, body })]);
    const hit = hits[0] as (typeof hits)[number];
    expect(hit.method).toBe('POST');
    expect(hit.body).toBe(JSON.stringify(body));
    expect(hit.headers).toMatchObject({ 'content-type': 'application/json', accept: 'application/json', 'accept-encoding': 'identity', 'user-agent': 'secure-ai-api-test-studio', 'x-trace': 't1' });
  });

  it('needs STUDIO_BEARER_TOKEN for an operation that requires auth, and never embeds it', async () => {
    const guarded = item(op({ requiresAuth: true }), [status()], {}, { requiresReview: true, reviewed: true });
    const missing = await runOne([guarded]);
    expect(missing.messages[0]).toMatch(/^\[studio:error\] CREDENTIAL_UNAVAILABLE/);
    expect(hits).toHaveLength(0);
    const { source } = build([guarded]);
    const [sent] = await run(source, { STUDIO_BEARER_TOKEN: token });
    expect(sent?.verdict).toBe('passed');
    expect(hits[0]?.headers['authorization']).toBe(`Bearer ${token}`);
    expect(source).not.toContain(token);
    expect(source).toContain('STUDIO_BEARER_TOKEN');
  });

  it('a transport error names only the error class, never the call log or the token', async () => {
    const dead = target({ origin: 'http://127.0.0.1:1' });
    const { source } = build([item(op({ requiresAuth: true }), [status()], {}, { requiresReview: true, reviewed: true })], [dead]);
    const [result] = await runGeneratedSuite(source, { STUDIO_ENVIRONMENT_ID: 'test', STUDIO_BEARER_TOKEN: token });
    expect(result?.verdict).toBe('error');
    expect(result?.messages[0]).toMatch(/^\[studio:error\] TRANSPORT: \w+$/);
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it('redacts the bearer value out of the response before assertions run', async () => {
    handler = jsonReply(JSON.stringify({ echo: `x-${token}-y` }));
    const guarded = item(op({ requiresAuth: true }), [{ type: 'json-equals', path: '/echo', expected: 'x-[REDACTED]-y' }], {}, { requiresReview: true, reviewed: true });
    const [result] = await run(build([guarded]).source, { STUDIO_BEARER_TOKEN: token });
    expect(result?.verdict).toBe('passed');
  });
});

describe('assertion parity with runAssertions', () => {
  const plain = ['hunt', 'er-22'].join('');
  const nullable30 = { type: 'object', required: ['a'], properties: { a: { type: 'string', nullable: true } } };
  const rows: { name: string; status?: number; type?: string | null; body: string; assertions: Assertion[] }[] = [
    { name: 'status match and mismatch', body: '{"a":1}', assertions: [status(200), status(201)] },
    { name: 'empty body', status: 204, type: null, body: '', assertions: [status(204), { type: 'json-exists', path: '/a' }] },
    { name: 'text/plain that looks like JSON', type: 'text/plain', body: '{"a":1}', assertions: [{ type: 'json-exists', path: '/a' }] },
    { name: 'application/problem+json', type: 'application/problem+json', body: '{"a":1}', assertions: [{ type: 'json-equals', path: '/a', expected: 1 }] },
    { name: 'invalid JSON under a JSON type', body: '{nope', assertions: [{ type: 'json-exists', path: '' }] },
    { name: 'invalid pointer ~2', body: '{"a":1}', assertions: [{ type: 'json-exists', path: '/a~2' }, { type: 'json-exists', path: 'a' }] },
    { name: 'array index 01 and out of range', body: '[1,2]', assertions: [{ type: 'json-exists', path: '/01' }, { type: 'json-exists', path: '/2' }, { type: 'json-exists', path: '/1' }] },
    { name: 'empty key', body: '{"":5,"a/b":6,"m~n":7}', assertions: [{ type: 'json-equals', path: '/', expected: 5 }, { type: 'json-equals', path: '/a~1b', expected: 6 }, { type: 'json-equals', path: '/m~0n', expected: 7 }] },
    { name: '1 vs 1.0 and string 1', body: '{"n":1.0,"s":"1"}', assertions: [{ type: 'json-equals', path: '/n', expected: 1 }, { type: 'json-equals', path: '/s', expected: 1 }] },
    { name: 'key order does not matter', body: '{"o":{"a":1,"b":[1,2]}}', assertions: [{ type: 'json-equals', path: '/o', expected: { b: [1, 2], a: 1 } }, { type: 'json-equals', path: '/o', expected: { b: [2, 1], a: 1 } }] },
    { name: 'own properties only', body: '{}', assertions: [{ type: 'json-exists', path: '/constructor' }, { type: 'json-exists', path: '/__proto__' }] },
    { name: '3.0 nullable pass', body: '{"a":null}', assertions: [{ type: 'schema', schema: nullable30, dialect: 'openapi-3.0' }] },
    { name: '3.0 nullable fail', body: '{"a":5}', assertions: [{ type: 'schema', schema: nullable30, dialect: 'openapi-3.0' }] },
    { name: 'schema on 3.1 with a missing required key', body: '{"b":1}', assertions: [{ type: 'schema', schema: { type: 'object', required: ['a'] }, dialect: 'openapi-3.1' }] },
    { name: 'redacted token fails an integer schema', body: '{"token":5}', assertions: [{ type: 'schema', schema: { type: 'object', properties: { token: { type: 'integer' } }, required: ['token'] }, dialect: 'openapi-3.1' }] },
    { name: 'redacted key in json-equals', body: JSON.stringify({ Password: plain }), assertions: [{ type: 'json-equals', path: '/Password', expected: '[REDACTED]' }, { type: 'json-equals', path: '/Password', expected: plain }] },
    { name: 'schema assertion without a dialect', body: '{"a":1}', assertions: [{ type: 'schema', schema: { type: 'object' } }] },
    { name: 'schema that is not assertable', body: '{"a":1}', assertions: [{ type: 'schema', schema: {}, dialect: 'openapi-3.0' }, { type: 'schema', schema: { type: 'object', 'x-studio-circular': true }, dialect: 'openapi-3.1' }, { type: 'schema', schema: { type: 'nope' }, dialect: 'openapi-3.1' }] },
  ];

  it.each(rows)('$name', async ({ status: statusCode = 200, type = 'application/json', body, assertions }) => {
    handler = (_req, res) => {
      res.statusCode = statusCode;
      if (type !== null) res.setHeader('content-type', type);
      res.end(body);
    };
    const operation = op();
    const exported = (await run(build([item(operation, assertions)]).source))[0] as HarnessResult;

    const executor = createRequestExecutor({
      collections: { findOperation: () => ({ collection, operation }) },
      registry: [target()],
      credentialStore: createInMemoryCredentialStore(),
      policy: createAuthorizationPolicy([]),
      outbound: { timeoutMs: 10_000, maxResponseBytes: 1_048_576 },
    });
    const result = await executor.execute({ collectionId: 'col_test', operationId: 'op1', environmentId: 'test', pathParams: {}, queryParams: {}, headers: {} });
    const expected = runAssertions(result, assertions).map(({ passed, message }) => ({ passed, message }));
    expect(exported.outcomes).toEqual(expected);
  });

  it('a declared content-length over 1 MB is refused before the body is read', async () => {
    handler = (_req, res) => {
      res.statusCode = 200;
      res.setHeader('content-length', '2000000');
      res.end();
    };
    const result = await runOne([item(op({ method: 'HEAD' }), [status()])]);
    expect(result.verdict).toBe('error');
    expect(result.messages[0]).toMatch(/^\[studio:error\] RESPONSE_TOO_LARGE/);
  });

  it('a body over 1 MB is an error, like the executor transport error', async () => {
    handler = jsonReply(JSON.stringify({ pad: 'x'.repeat(1_048_600) }));
    const result = await runOne([item(op(), [status()])]);
    expect(result.verdict).toBe('error');
    expect(result.messages[0]).toMatch(/^\[studio:error\] RESPONSE_TOO_LARGE/);
  });
});

describe('plan coverage', () => {
  it('every input case appears exactly once as exported, skipped or blocked, each with a warning when it is not exported', () => {
    const items = [
      item(op({ id: 'ready' }), [status()]),
      item(op({ id: 'unreviewed' }), [status()], {}, { requiresReview: true }),
      item(op({ id: 'noassert' }), []),
      item(op({ id: 'serial', parameters: [param('q', 'query', false)] }), [status()], { queryParams: { q: '1' } }),
      item(op({ id: 'emptypath', path: '/e/{id}', parameters: [param('id', 'path')] }), [status()], { pathParams: { id: '' } }),
      item(op({ id: 'options', method: 'OPTIONS' }), [status()]),
      item(op({ id: 'badheader', parameters: [] }), [status()], { headers: { Authorization: 'x' } }),
      item(op({ id: 'ready' }), [status(418)], {}, { intentionalFailure: true }),
    ];
    const { cases, warnings } = build(items);
    expect(cases.map((c) => c.caseId)).toEqual(items.map((i) => i.testCase.id));
    expect(cases.map((c) => [c.status, c.reason])).toEqual([
      ['exported', undefined],
      ['skipped', 'not-reviewed'],
      ['skipped', 'no-assertions'],
      ['skipped', 'unsupported-serialization'],
      ['blocked', 'invalid-request'],
      ['blocked', 'unsupported-method'],
      ['blocked', 'invalid-request'],
      ['exported', undefined],
    ]);
    for (const c of cases.filter((x) => x.status !== 'exported')) expect(warnings.some((w) => w.startsWith(`${c.caseId}:`))).toBe(true);
    expect(cases[7]?.title).toContain('CH-07 demo: intentional failure, not a Charge defect');
  });

  it('blocked and skipped tests mirror the W3 verdicts: skipped is skipped, a refusal is an error', async () => {
    const items = [
      item(op(), [status()], {}, { requiresReview: true }),
      item(op({ path: '/e/{id}', parameters: [param('id', 'path')] }), [status()], { pathParams: { id: '..' } }),
      item(op({ method: 'OPTIONS' }), [status()]),
    ];
    const results = await run(build(items).source);
    expect(results.map((r) => r.verdict)).toEqual(['skipped', 'error', 'error']);
    expect(results[1]?.messages[0]).toMatch(/^\[studio:error\] VALIDATION_FAILED: Invalid path parameter value/);
    expect(results[2]?.messages[0]).toMatch(/^\[studio:error\] UNSUPPORTED_METHOD/);
    expect(hits).toHaveLength(0);
  });

  it('a method the export environment forbids is blocked, not exported', () => {
    const { cases } = build([item(op({ method: 'POST' }), [status()])], [target({ allowedMethods: ['GET'] })]);
    expect(cases[0]).toMatchObject({ status: 'blocked', reason: 'invalid-request', errorCode: 'DESTINATION_DENIED' });
  });

  it('a schema that cannot be asserted is marked in a comment and a warning, and fails with the runAssertions message', async () => {
    const { cases, warnings, source } = build([item(op(), [status(), { type: 'schema', schema: {}, dialect: 'openapi-3.0' }])]);
    expect(cases[0]?.assertions).toEqual([
      { type: 'status', mode: 'checked' },
      { type: 'schema', mode: 'recorded-failure', note: 'Schema not assertable (empty)' },
    ]);
    expect(warnings.join('\n')).toContain('not exported as a check');
    expect(source).toContain('// schema assertion not exported as a check: Schema not assertable _empty_');
    const [result] = await run(source);
    expect(result).toMatchObject({ verdict: 'failed', messages: ['Schema not assertable (empty)'] });
  });

  it.each([[-0], [undefined], [Number.NaN]])('an expected value %s that cannot be embedded exactly blocks the case', (expected) => {
    const { cases, warnings } = build([item(op(), [{ type: 'json-equals', path: '/a', expected }])]);
    expect(cases[0]).toMatchObject({ status: 'blocked', reason: 'unserializable' });
    expect(warnings[0]).toContain('unserializable');
  });
});

describe('stored suites', () => {
  const bearerCollection = (names: string[] = ['Bearer']): ApiCollection =>
    ({
      id: 'col_test',
      title: 'Demo',
      version: '1',
      securitySchemes: names.map((name) => ({ name, type: 'http', scheme: name.toLowerCase() })),
    }) as unknown as ApiCollection;
  const secured = (id: string, scheme = 'Bearer'): ApiOperation =>
    op({ id, requiresAuth: true, security: [{ schemes: [{ name: scheme, scopes: [] }] }] } as Partial<ApiOperation>);
  let seq = 0;
  const stored = (operation: ApiOperation, over: Partial<StoredTestCase> & { authIntent?: AuthIntent } = {}): StoredTestCase => {
    seq += 1;
    return {
      id: `tcr_${seq.toString(16).padStart(16, '0')}`,
      operationId: operation.id,
      category: 'positive',
      request: { operationId: operation.id, environmentId: 'test', pathParams: {}, queryParams: {}, headers: {} },
      assertions: [status()],
      requiresReview: true,
      rationale: '',
      collectionId: 'col_test',
      name: `Case ${seq}`,
      description: '',
      notes: '',
      origin: 'manual',
      generation: null,
      duplicatedFrom: null,
      authIntent: 'configured',
      preconditions: [],
      reviewStatus: 'approved',
      revision: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      approvedAt: null,
      approvedRevision: null,
      modified: false,
      hasGeneratedBaseline: false,
      validation: { valid: true, draft: false, issues: [] },
      ...over,
    } as StoredTestCase;
  };
  const source = (cases: StoredTestCase[]): StoredExportSource => ({
    getRevision: (ref: TestCaseRef) => cases.find((c) => c.id === ref.id && c.revision === ref.revision),
    get: (id: string) => {
      const hit = cases.find((c) => c.id === id);
      if (hit === undefined) throw new AppError(404, 'NOT_FOUND', 'not found');
      return hit;
    },
  });
  const profiles = [
    { id: 'prof-a', label: 'A', kind: 'static-bearer', scheme: 'bearer', environmentId: 'test' },
    { id: 'prof-b', label: 'B', kind: 'static-basic', scheme: 'basic', environmentId: 'test' },
    { id: 'ref-main', label: 'M', kind: 'static-bearer', scheme: 'bearer', environmentId: 'test' },
  ] as ReturnType<AuthManager['profiles']>;
  const authzFor = (operations: ApiOperation[], permit = true): ExportAuthDeps => ({
    policy: createAuthorizationPolicy(
      permit
        ? [
            {
              id: 'rule-1',
              environmentId: 'test',
              api: { title: 'Demo', version: '1' },
              note: 'test',
              operations: operations.map((o) => ({ method: o.method, path: o.path })),
              credentialRefs: ['prof-a', 'prof-b', 'ref-main'],
            },
          ]
        : [],
    ),
    auth: {
      profiles: () => profiles,
      isTokenOperation: () => false,
      resolve: (_ref, binding) => ({ ok: true, scheme: binding.scheme, headerValue: 'X', secrets: [] }),
    },
  });
  const exportOf = (cases: StoredTestCase[], operations: ApiOperation[], collectionOver?: ApiCollection, refs?: TestCaseRef[], permit = true) => {
    const col = { ...(collectionOver ?? collection), title: 'Demo', version: '1', id: 'col_test', operations } as ApiCollection;
    return exportStored(
      { collectionId: 'col_test', environmentId: 'test', refs: refs ?? cases.map((c) => ({ id: c.id, revision: c.revision })) },
      { collection: col, registry: [target()], testCases: source(cases), authz: authzFor(operations, permit) },
    );
  };
  const withRef = (credentialRef?: string): Partial<StoredTestCase> => ({
    request: { operationId: 'x', environmentId: 'test', pathParams: {}, queryParams: {}, headers: {}, ...(credentialRef === undefined ? {} : { credentialRef }) },
  });
  const SYNTH = ['Bearer ', 'qtek-synthetic-', 'invalid-export'].join('');

  it('manual and modified cases export with current assertions', async () => {
    const o = op();
    const manual = stored(o, { assertions: [status(200)] });
    const edited = stored(o, { origin: 'generated', modified: true, assertions: [status(201)] });
    const out = exportOf([manual, edited], [o]);
    expect(out.cases.map((c) => [c.status, c.origin])).toEqual([['exported', 'manual'], ['exported', 'modified']]);
    expect(out.cases[1]?.caseRef).toEqual({ id: edited.id, revision: 1 });
    handler = jsonReply('{"ok":true}', 200);
    expect((await run(out.source)).map((r) => r.verdict)).toEqual(['passed', 'failed']);
  });

  it('multi-operation suite keeps per-op assertions', async () => {
    const a = op({ id: 'opA', path: '/a' });
    const b = op({ id: 'opB', path: '/b' });
    const out = exportOf([stored(a, { assertions: [status(200)] }), stored(b, { assertions: [status(404)] })], [a, b]);
    handler = (req, res) => jsonReply('{}', req.url === '/a' ? 200 : 404)(req, res);
    expect((await run(out.source)).map((r) => r.verdict)).toEqual(['passed', 'passed']);
  });

  it('state-changing case is blocked, never rendered as a request', async () => {
    const o = op({ method: 'DELETE', path: '/del' });
    const out = exportOf([stored(o)], [o]);
    expect(out.cases[0]).toMatchObject({ status: 'blocked', reason: 'state-changing' });
    expect(out.source).not.toContain('"pathAndQuery":"/del"');
    const [result] = await run(out.source);
    expect(result?.verdict).toBe('error');
    expect(hits).toHaveLength(0);
  });

  it('unresolved variable blocked', () => {
    const o = op({ parameters: [param('q', 'query')] });
    const c = stored(o, { request: { operationId: o.id, environmentId: 'test', pathParams: {}, queryParams: { q: '{{id}}' }, headers: {} } });
    expect(exportOf([c], [o]).cases[0]).toMatchObject({ status: 'blocked', reason: 'unresolved-variable' });
  });

  it('intent none never reads STUDIO_BEARER_TOKEN', async () => {
    const o = secured('opS');
    const out = exportOf([stored(o, { authIntent: 'none' })], [o], bearerCollection());
    expect(out.setup.envVars.map((v) => v.name)).toEqual(['STUDIO_ENVIRONMENT_ID']);
    const [result] = await run(out.source);
    expect(result?.verdict).toBe('passed');
    expect(hits[0]?.headers['authorization']).toBeUndefined();
  });

  it('synthetic-invalid uses the fixed literal', async () => {
    const o = secured('opS');
    const out = exportOf([stored(o, { authIntent: 'synthetic-invalid' })], [o], bearerCollection());
    expect(out.setup.envVars.map((v) => v.name)).not.toContain('STUDIO_BEARER_TOKEN');
    await run(out.source);
    expect(hits[0]?.headers['authorization']).toBe(SYNTH);
  });

  it('configured intent needs a bearer alternative and the token', async () => {
    const o = secured('opS');
    const ok = exportOf([stored(o, withRef('prof-a'))], [o], bearerCollection());
    expect(ok.setup.envVars.find((v) => v.name === 'STUDIO_BEARER_TOKEN')?.required).toBe(true);
    await run(ok.source, { STUDIO_BEARER_TOKEN: token });
    expect(hits[0]?.headers['authorization']).toBe(`Bearer ${token}`);
    const basic = secured('opB', 'Basic');
    expect(exportOf([stored(basic, withRef('prof-b'))], [basic], bearerCollection(['Basic'])).cases[0]).toMatchObject({ status: 'blocked', reason: 'auth-unsupported' });
  });

  it('configured case with no credential selected is blocked like the run, not sent as bearer', () => {
    const o = secured('opS');
    const out = exportOf([stored(o, withRef())], [o], bearerCollection());
    expect(out.cases[0]).toMatchObject({ status: 'blocked', reason: 'invalid-request' });
    expect(out.source).not.toContain('\\"auth\\":\\"bearer\\"');
    expect(out.setup.envVars.map((v) => v.name)).not.toContain('STUDIO_BEARER_TOKEN');
  });

  it('a basic profile on a Basic+Bearer operation is auth-unsupported, not a bearer request', () => {
    const o = op({
      id: 'opM',
      requiresAuth: true,
      security: [{ schemes: [{ name: 'Basic', scopes: [] }] }, { schemes: [{ name: 'Bearer', scopes: [] }] }],
    } as Partial<ApiOperation>);
    const col = { ...bearerCollection(['Basic', 'Bearer']) };
    expect(exportOf([stored(o, withRef('prof-b'))], [o], col).cases[0]).toMatchObject({ status: 'blocked', reason: 'auth-unsupported' });
    expect(exportOf([stored(o, withRef('prof-b'))], [o], col).source).not.toContain('\\"auth\\":\\"bearer\\"');
    expect(exportOf([stored(o, { ...withRef(), authIntent: 'synthetic-invalid' })], [o], col).cases[0]).toMatchObject({ status: 'blocked', reason: 'auth-unsupported' });
  });

  it('optional auth with no matching profile exports anonymous, as the run sends it', () => {
    const o = op({ id: 'opO', requiresAuth: false, authOptional: true, security: [{ schemes: [{ name: 'Bearer', scopes: [] }] }, { schemes: [] }] } as Partial<ApiOperation>);
    const out = exportOf([stored(o, withRef())], [o], bearerCollection());
    expect(out.cases[0]).toMatchObject({ status: 'exported' });
    expect(out.source).toContain('\\"auth\\":\\"none\\"');
    expect(out.setup.envVars.map((v) => v.name)).not.toContain('STUDIO_BEARER_TOKEN');
  });

  it('a configured bearer case with no authorization rule is blocked', () => {
    const o = secured('opS');
    const out = exportOf([stored(o, withRef('prof-a'))], [o], bearerCollection(), undefined, false);
    expect(out.cases[0]).toMatchObject({ status: 'blocked', reason: 'invalid-request' });
    expect(out.source).not.toContain('\\"auth\\":\\"bearer\\"');
  });

  it('credential ref appears as a name only; no token or secret in source', () => {
    const o = secured('opS');
    const c = stored(o, withRef('ref-main'));
    const out = exportOf([c], [o], bearerCollection());
    expect(out.source).toContain('// Credential reference: ref-main (resolve outside this file)');
    expect(out.cases[0]?.credentialRef).toBe('ref-main');
    const everything = JSON.stringify(out);
    expect(everything).not.toContain(token);
  });

  it('stale ref blocked revision-changed, deleted ref case-deleted', () => {
    const o = op();
    const c = stored(o, { revision: 2 });
    const out = exportOf([c], [o], undefined, [{ id: c.id, revision: 1 }, { id: 'tcr_00000000000000ff', revision: 1 }]);
    expect(out.cases.map((x) => [x.status, x.reason])).toEqual([['blocked', 'revision-changed'], ['blocked', 'case-deleted']]);
  });

  it('an unapproved case is skipped like a run', () => {
    const o = op();
    expect(exportOf([stored(o, { reviewStatus: 'review-required' })], [o]).cases[0]).toMatchObject({ status: 'skipped', reason: 'not-reviewed' });
  });

  it('legacy output is deterministic and keeps the bearer mapping', () => {
    const items = [item(op({ requiresAuth: true }), [status()], {}, { requiresReview: true, reviewed: true }), item(op(), [status()])];
    const first = build(items);
    expect(build(items).source).toBe(first.source);
    expect(first.source).toContain('\\"auth\\":\\"bearer\\"');
    expect(first.source).toContain('\\"auth\\":\\"none\\"');
    expect(first.source).not.toContain('Credential reference');
  });
});
