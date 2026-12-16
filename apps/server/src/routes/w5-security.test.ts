import {
  AiAssistResponseSchema,
  AiContextPreviewResponseSchema,
  AiStatusResponseSchema,
  ErrorEnvelopeSchema,
  ExecutionResultSchema,
  ExportPlaywrightResponseSchema,
  GenerateTestsResponseSchema,
  ImportResponseSchema,
  TestRunDetailSchema,
  type RunCaseInput,
  type TargetConfig,
  type TestCase,
  type TestRunDetail,
} from '@studio/contracts';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { createFallbackApp } from '../fallback/fallback-app.js';
import { createMockProvider, type AiProvider } from '../modules/ai/provider.js';
import type { CredentialStore } from '../modules/security/credentials.js';
import { startTestServer, type TestServer } from '../test-utils/start-test-server.js';

// Built at runtime: never a literal next to a sensitive key (check:secrets).
const canary = ['w5', '-can', 'ary-', randomUUID()].join('');
/** Planted in spec text only (descriptions, examples, defaults): user data that must still never reach a provider. */
const specCanary = ['w5', '-spec', 'ary-', randomUUID()].join('');
const store: CredentialStore = { listRefs: () => [{ id: 'ref1', label: 'Test credential' }], has: (ref) => ref === 'ref1' };
const envId = 'local-target';

const jsonOk = { description: 'ok', content: { 'application/json': { schema: { type: 'object' } } } };
const spec = JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'W5 security demo (synthetic)', version: '1', description: specCanary },
  components: { securitySchemes: { Bearer: { type: 'http', scheme: 'bearer' } } },
  paths: {
    '/leaky': { get: { operationId: 'getLeaky', description: specCanary, responses: { '200': { ...jsonOk, description: specCanary } } } },
    '/secure': {
      get: {
        operationId: 'getSecure',
        security: [{ Bearer: [] }],
        parameters: [{ name: 'q', in: 'query', example: specCanary, schema: { type: 'string', default: specCanary } }],
        responses: { '200': jsonOk },
      },
    },
    '/broken': { get: { operationId: 'getBroken', summary: 'Broken endpoint', responses: { '200': jsonOk } } },
    '/hop': { get: { operationId: 'getHop', responses: { '200': jsonOk } } },
  },
});
const externalRefSpec = JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'External ref (synthetic)', version: '1' },
  components: { schemas: { Bad: { $ref: 'https://evil.test/x.json#/A' } } },
  paths: { '/x': { get: { operationId: 'getX', responses: { '200': jsonOk } } } },
});

let registry: TargetConfig[] = [];
let target: TestServer;
let redirectTarget: TestServer;
let studio: TestServer;
let hits = 0;
let redirectHits = 0;
let seenAuth: string[] = [];
let collectionId = '';
let ops: Record<string, string> = {};
const cases: Record<string, TestCase> = {};
let run: TestRunDetail;
const payloads: string[] = [];

const recordingMock: AiProvider = {
  ...createMockProvider(),
  complete: (req, signal) => {
    payloads.push(JSON.stringify(req));
    return createMockProvider().complete(req, signal);
  },
};

const appConfig = (aiMode: 'mock' | 'disabled') => ({ host: '127.0.0.1', port: 0, aiMode, chargeDemoEnabled: false }) as const;
const post = (path: string, body: unknown, base = studio.baseUrl): Promise<Response> =>
  fetch(`${base}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = ErrorEnvelopeSchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  return body.error;
}
const executeBody = (operationId: string, over: Record<string, unknown> = {}) => ({
  collectionId,
  operationId,
  environmentId: envId,
  pathParams: {},
  queryParams: {},
  headers: {},
  ...over,
});
const runBody = (list: TestCase[], reviewed: boolean) => ({
  collectionId,
  environmentId: envId,
  cases: list.map((c): RunCaseInput => ({ ...c, reviewed })),
});
const coverageReq = (name: string) => ({ action: 'coverage-suggestions', collectionId, operationId: ops[name], environmentId: envId });

async function importSpec(content: string) {
  return ImportResponseSchema.parse(await (await post('/openapi/import', { source: 'file', filename: 'w5.json', content })).json());
}

// Captures everything the process prints from beforeAll to afterAll; it still passes writes through.
const logged: string[] = [];
const restore: (() => void)[] = [];
function captureLogs(): void {
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const spy = vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(inspect(args, { depth: 8 })));
    restore.push(() => spy.mockRestore());
  }
  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write.bind(stream) as (...args: unknown[]) => boolean;
    const spy = vi.spyOn(stream, 'write').mockImplementation(((...args: unknown[]) => {
      logged.push(String(args[0]));
      return original(...args);
    }) as typeof stream.write);
    restore.push(() => spy.mockRestore());
  }
}

beforeAll(async () => {
  captureLogs();
  const redirected = express();
  redirected.use((_req, res) => {
    redirectHits += 1;
    res.json({ reached: true });
  });
  redirectTarget = await startTestServer(redirected);

  const counted = express();
  counted.use((req, _res, next) => {
    hits += 1;
    const auth = req.headers['authorization'];
    if (typeof auth === 'string') seenAuth.push(auth);
    next();
  });
  counted.get('/leaky', (_req, res) => {
    res.setHeader('set-cookie', `s=${canary}`);
    res.json({ id: 1, token: canary, password: canary, nested: { client_secret: canary } });
  });
  counted.get('/secure', (req, res) => {
    res.json({ echo: req.headers['authorization'] });
  });
  counted.get('/broken', (_req, res) => {
    res.status(500).json({ token: canary });
  });
  counted.get('/hop', (_req, res) => {
    res.redirect(302, `${redirectTarget.baseUrl}/never`);
  });
  counted.use(createFallbackApp());
  target = await startTestServer(counted);

  registry = [
    { id: envId, label: 'Local target', status: 'enabled', verification: 'synthetic-fallback', origin: target.baseUrl, allowedMethods: ['GET'], allowPrivateNetwork: true },
  ];
  studio = await startTestServer(
    createApp({
      config: appConfig('mock'),
      registry,
      specSources: [],
      credentialStore: store,
      authConfig: {
        profiles: [],
        configErrors: {},
        rules: [
          {
            id: 'secure-get',
            environmentId: envId,
            api: { title: 'W5 security demo (synthetic)', version: '1' },
            operations: [{ method: 'GET', path: '/secure' }],
            credentialRefs: ['ref1'],
            note: 'test setup',
          },
        ],
      },
      credentialResolver: () => ({ scheme: 'bearer', value: canary }),
      ai: { provider: recordingMock },
    }),
  );

  const imported = await importSpec(spec);
  collectionId = imported.collection.id;
  ops = Object.fromEntries(imported.collection.operations.map((o) => [o.originalOperationId ?? o.id, o.id]));
  for (const name of ['getLeaky', 'getBroken', 'getHop']) {
    const out = GenerateTestsResponseSchema.parse(
      await (await post('/tests/generate', { collectionId, operationId: ops[name], categories: ['positive'], environmentId: envId })).json(),
    );
    cases[name] = out.cases[0] as TestCase;
  }
  const ran = await post('/tests/run', runBody(Object.values(cases), true));
  expect(ran.status).toBe(201);
  run = TestRunDetailSchema.parse(await ran.json());
});
afterAll(async () => {
  for (const undo of restore) undo();
  await Promise.all([target.close(), redirectTarget.close(), studio.close()]);
});
beforeEach(() => {
  hits = 0;
  redirectHits = 0;
  seenAuth = [];
  payloads.length = 0;
});

describe('G7 canary', () => {
  it('canary is absent from the execute response', async () => {
    const secure = await post('/requests/execute', executeBody(ops['getSecure'] ?? '', { credentialRef: 'ref1' }));
    const secureText = await secure.text();
    expect(secure.status).toBe(200);
    // The seam is live: the target did receive the credential.
    expect(seenAuth).toEqual([`Bearer ${canary}`]);
    expect(secureText).not.toContain(canary);
    expect(secureText).toContain('[REDACTED]');
    const leaky = await post('/requests/execute', executeBody(ops['getLeaky'] ?? ''));
    const leakyText = await leaky.text();
    expect(ExecutionResultSchema.parse(JSON.parse(leakyText)).outcome).toBe('response');
    expect(leakyText).not.toContain(canary);
    expect(leakyText).toContain('[REDACTED]');
  });

  it('canary is absent from the stored run and report', async () => {
    expect(run.results.map((r) => [r.path, r.verdict])).toEqual([
      ['/leaky', 'passed'],
      ['/broken', 'failed'],
      ['/hop', 'failed'],
    ]);
    const res = await fetch(`${studio.baseUrl}/api/runs/${run.id}`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain(canary);
    expect(JSON.stringify(run)).not.toContain(canary);
  });

  it('canary is absent from the export source', async () => {
    const res = await post('/export/playwright', runBody(Object.values(cases), true));
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(ExportPlaywrightResponseSchema.parse(JSON.parse(text)).source).not.toContain(canary);
    expect(text).not.toContain(canary);
  });

  it('canary is absent from the AI context, the AI responses and every provider payload', async () => {
    const failed = run.results.find((r) => r.path === '/broken');
    const requests = [
      { action: 'failure-analysis', runId: run.id, testCaseId: failed?.testCaseId },
      coverageReq('getSecure'),
      coverageReq('getLeaky'),
    ];
    const texts: string[] = [];
    for (const req of requests) {
      const preview = await post('/ai/context', req);
      texts.push(await preview.clone().text());
      const previewContext = AiContextPreviewResponseSchema.parse(await preview.json()).context;
      const assist = await post('/ai/assist', req);
      texts.push(await assist.clone().text());
      const out = AiAssistResponseSchema.parse(await assist.json());
      expect(out.context).toEqual(previewContext);
      expect(JSON.parse(payloads.at(-1) ?? '{}')).toEqual({ action: req.action, context: out.context });
    }
    expect(payloads).toHaveLength(3);
    for (const text of [...texts, ...payloads]) {
      expect(text).not.toContain(canary);
      expect(text).not.toContain(specCanary);
    }
  });
});

describe('G7 egress', () => {
  it('refuses a forbidden destination without contacting it', async () => {
    await expectError(await post('/openapi/import', { source: 'spec-url', url: `${target.baseUrl}/openapi.json` }), 403, 'DESTINATION_DENIED');
    await expectError(await post('/openapi/import', { source: 'spec-url', url: 'http://127.0.0.1.evil.test:4010/openapi.json' }), 403, 'DESTINATION_DENIED');
    await expectError(await post('/requests/execute', executeBody(ops['getLeaky'] ?? '', { environmentId: 'evil' })), 400, 'UNKNOWN_ENVIRONMENT');
    expect(hits).toBe(0);
  });

  it('blocks an external $ref without a request', async () => {
    await expectError(await post('/openapi/import', { source: 'file', filename: 'x.json', content: externalRefSpec }), 400, 'EXTERNAL_REF_BLOCKED');
    expect(hits).toBe(0);
    expect(redirectHits).toBe(0);
  });

  it('reports a redirect without following it', async () => {
    const res = await post('/requests/execute', executeBody(ops['getHop'] ?? ''));
    const out = ExecutionResultSchema.parse(await res.json());
    expect(out).toMatchObject({ outcome: 'response', statusCode: 302, redirectBlocked: { location: `${redirectTarget.baseUrl}/never` } });
    expect(hits).toBe(1);
    expect(redirectHits).toBe(0);
    const hop = run.results.find((r) => r.path === '/hop');
    expect(hop?.evidence?.redirectBlocked).toBe(true);
  });

  it.each(['Authorization', 'Host', 'Cookie'])('refuses a %s header override without a request', async (name) => {
    const err = await expectError(await post('/requests/execute', executeBody(ops['getLeaky'] ?? '', { headers: { [name]: 'x' } })), 400, 'VALIDATION_FAILED');
    expect(err.details?.[0]?.path).toBe(`headers.${name}`);
    expect(hits).toBe(0);
  });
});

describe('provider modes over the route', () => {
  const appWith = (aiMode: 'mock' | 'disabled', ai: NonNullable<Parameters<typeof createApp>[0]['ai']>) =>
    startTestServer(createApp({ config: appConfig(aiMode), registry, specSources: [], ai }));
  const coverageOn = async (server: TestServer) => {
    const imported = ImportResponseSchema.parse(await (await post('/openapi/import', { source: 'file', filename: 'w5.json', content: spec }, server.baseUrl)).json());
    const operation = imported.collection.operations.find((o) => o.originalOperationId === 'getLeaky');
    return { action: 'coverage-suggestions', collectionId: imported.collection.id, operationId: operation?.id, environmentId: envId };
  };

  it('an unavailable provider fails closed: 503 AI_UNAVAILABLE, no summary, no mock output, no error text', async () => {
    const rejecting: AiProvider = { ...createMockProvider(), id: 'rejecting', complete: () => Promise.reject(new Error(`down ${canary}`)) };
    const hanging: AiProvider = { ...createMockProvider(), id: 'hanging', complete: () => new Promise<unknown>(() => undefined) };
    for (const [provider, timeoutMs] of [[rejecting, undefined], [hanging, 50]] as const) {
      const server = await appWith('mock', { provider, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
      try {
        const res = await post('/ai/assist', await coverageOn(server), server.baseUrl);
        const text = await res.text();
        expect(res.status).toBe(503);
        expect(ErrorEnvelopeSchema.parse(JSON.parse(text)).error.code).toBe('AI_UNAVAILABLE');
        expect(text).not.toContain('summary');
        expect(text).not.toContain('MOCK');
        expect(text).not.toContain(canary);
      } finally {
        await server.close();
      }
    }
  });

  it('disabled mode answers with a structured error, and the preview still works', async () => {
    const server = await appWith('disabled', { provider: null });
    try {
      expect(AiStatusResponseSchema.parse(await (await fetch(`${server.baseUrl}/api/ai/status`)).json())).toMatchObject({ mode: 'disabled', label: 'DISABLED', available: false });
      const req = await coverageOn(server);
      await expectError(await post('/ai/assist', req, server.baseUrl), 503, 'AI_DISABLED');
      const preview = await post('/ai/context', req, server.baseUrl);
      expect(preview.status).toBe(200);
      expect(AiContextPreviewResponseSchema.parse(await preview.json())).toMatchObject({ mode: 'disabled', label: 'DISABLED' });
    } finally {
      await server.close();
    }
  });

  it('the status shows the actual mode: mock, labelled MOCK', async () => {
    const status = AiStatusResponseSchema.parse(await (await fetch(`${studio.baseUrl}/api/ai/status`)).json());
    expect(status).toMatchObject({ mode: 'mock', label: 'MOCK', available: true, provider: { id: 'mock' } });
    expect(status.limitations.join(' ')).toContain('not produced by an AI model');
  });

  it('rejects invalid proposals with a visible reason that never echoes the proposal values', async () => {
    const good = { id: 'x', operationId: '', category: 'positive', request: { operationId: '', environmentId: envId, pathParams: {}, queryParams: {}, headers: {} }, assertions: [{ type: 'status', expected: 200 }], requiresReview: false, rationale: 'r' };
    const server = await appWith('mock', {
      provider: {
        ...createMockProvider(),
        complete: (req) => {
          const operationId = req.context.kind === 'coverage-suggestions' ? req.context.operation.operationId : '';
          const withOp = { ...good, operationId, request: { ...good.request, operationId } };
          return Promise.resolve({
            summary: 's',
            suggestions: [],
            proposedTests: [
              withOp,
              { ...withOp, operationId: canary },
              { ...withOp, request: { ...withOp.request, queryParams: { [canary]: 5 } } },
              { ...withOp, category: canary },
              { ...withOp, [canary]: 1, rationale: 7 },
            ],
          });
        },
      },
    });
    try {
      const req = await coverageOn(server);
      const res = await post('/ai/assist', req, server.baseUrl);
      const text = await res.text();
      expect(res.status).toBe(200);
      const out = AiAssistResponseSchema.parse(JSON.parse(text));
      expect(out.proposedTests).toHaveLength(1);
      expect(out.rejected.map((r) => r.index)).toEqual([1, 2, 3, 4]);
      expect(out.rejected.every((r) => r.reason.length > 0)).toBe(true);
      expect(text).not.toContain(canary);
    } finally {
      await server.close();
    }
  });
});

describe('G8: explicit review before execution', () => {
  it('assist sends nothing; an unreviewed proposal is skipped with zero hits; a reviewed one runs once; a tampered one is refused', async () => {
    const assist = AiAssistResponseSchema.parse(await (await post('/ai/assist', coverageReq('getLeaky'))).json());
    expect(hits).toBe(0);
    const proposal = assist.proposedTests[0] as TestCase;
    expect(proposal).toMatchObject({ requiresReview: true });
    expect(proposal.id).toMatch(/^ai_[0-9a-f]{16}$/);

    const unreviewed = TestRunDetailSchema.parse(await (await post('/tests/run', runBody([proposal], false))).json());
    expect(unreviewed.results[0]).toMatchObject({ verdict: 'skipped', skipReason: 'not-reviewed' });
    expect(hits).toBe(0);

    const exportedUnreviewed = ExportPlaywrightResponseSchema.parse(await (await post('/export/playwright', runBody([proposal], false))).json());
    expect(exportedUnreviewed.cases[0]).toMatchObject({ status: 'skipped', reason: 'not-reviewed' });
    const exportedReviewed = ExportPlaywrightResponseSchema.parse(await (await post('/export/playwright', runBody([proposal], true))).json());
    expect(exportedReviewed.cases[0]).toMatchObject({ status: 'exported' });
    expect(hits).toBe(0);

    const reviewed = TestRunDetailSchema.parse(await (await post('/tests/run', runBody([proposal], true))).json());
    expect(reviewed.results[0]).toMatchObject({ verdict: 'passed', reviewed: true });
    expect(hits).toBe(1);

    const tampered = { ...proposal, assertions: [{ type: 'status' as const, expected: 201 }] };
    const err = await expectError(await post('/tests/run', runBody([tampered], true)), 400, 'VALIDATION_FAILED');
    expect(err.details?.[0]?.path).toBe('cases.0');
    expect(hits).toBe(1);
  });
});

describe('G7 logs (runs last)', () => {
  it('canary is absent from captured server logs and stdio', () => {
    console.log(['log', 'capture', 'probe'].join('-'));
    expect(logged.some((l) => l.includes('log-capture-probe'))).toBe(true);
    const everything = logged.join('\n');
    expect(everything).not.toContain(canary);
    expect(everything).not.toContain(specCanary);
  });
});
