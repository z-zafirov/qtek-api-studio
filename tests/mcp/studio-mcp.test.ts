import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { GenerateTestsResponseSchema, ImportResponseSchema, TestRunDetailSchema, type TargetConfig } from '@studio/contracts';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStudioMcpServer } from '../../apps/mcp/src/server.js';
import { createStudioClient } from '../../apps/mcp/src/studio-client.js';
import { createApp } from '../../apps/server/src/app.js';
import { loadAuthConfig } from '../../apps/server/src/modules/security/auth-config.js';
import { createFallbackApp } from '../../apps/server/src/fallback/fallback-app.js';
import { startTestServer, type TestServer } from '../../apps/server/src/test-utils/start-test-server.js';

const fixtureText = readFileSync(new URL('../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');
const envId = 'charge-fallback';

let fallback: TestServer;
let studio: TestServer;
let mcp: Client;
let collectionId = '';
let hits = 0;
const ops: Record<string, string> = {};
const realFetch = globalThis.fetch;
const requested: string[] = [];

interface Listed {
  cases: { caseId: string; requiresReview: boolean }[];
}
async function tool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await mcp.callTool({ name, arguments: args });
  expect(res.isError, JSON.stringify(res.content)).not.toBe(true);
  return res.structuredContent as T;
}
const generate = (name: string) => tool<Listed>('generate_test_cases', { collectionId, operationId: ops[name], categories: ['positive'], environmentId: envId });
const firstId = async (name: string): Promise<string> => (await generate(name)).cases[0]?.caseId ?? '';
const selection = async (...names: string[]) => ({
  collectionId,
  environmentId: envId,
  selections: await Promise.all(names.map(async (name) => ({ operationId: ops[name], categories: ['positive'], caseIds: [await firstId(name)] }))),
});
const post = (path: string, body: unknown) => fetch(`${studio.baseUrl}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeAll(async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    requested.push(String(input));
    return realFetch(input, init);
  });
  const counted = express();
  counted.use((_req, _res, next) => {
    hits += 1;
    next();
  });
  counted.use(createFallbackApp());
  fallback = await startTestServer(counted);
  const target: TargetConfig = {
    id: envId,
    label: 'Fallback',
    status: 'enabled',
    verification: 'synthetic-fallback',
    origin: fallback.baseUrl,
    allowedMethods: ['GET'],
    allowPrivateNetwork: true,
  };
  studio = await startTestServer(createApp({ config: { host: '127.0.0.1', port: 0, chargeDemoEnabled: false }, registry: [target], specSources: [] }));
  const imported = ImportResponseSchema.parse(await (await post('/openapi/import', { source: 'file', filename: 'x.json', content: fixtureText })).json());
  collectionId = imported.collection.id;
  for (const o of imported.collection.operations) ops[o.originalOperationId ?? o.id] = o.id;

  const server = createStudioMcpServer({ client: createStudioClient({ baseUrl: studio.baseUrl }) });
  mcp = new Client({ name: 'e2e', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), mcp.connect(b)]);
});
afterAll(async () => {
  await mcp.close();
  await Promise.all([fallback.close(), studio.close()]);
  vi.restoreAllMocks();
});

describe('MCP server against a real Studio and the FALLBACK API', () => {
  it('reports the data source and reads collections, operations and environments', async () => {
    expect(await tool('studio_status')).toMatchObject({ dataSource: 'fallback', studioUrl: studio.baseUrl });
    expect((await tool<{ collections: { id: string }[] }>('list_collections')).collections.map((c) => c.id)).toEqual([collectionId]);
    const listed = await tool<{ operations: { operationId: string }[] }>('list_operations', { collectionId });
    expect(listed.operations.map((o) => o.operationId).sort()).toEqual(Object.values(ops).sort());
    expect((await tool<{ environments: { id: string }[] }>('list_environments')).environments.map((e) => e.id)).toContain(envId);
  });
  it('generates identical case ids for the same input', async () => {
    const ids = (l: Listed) => l.cases.map((c) => c.caseId);
    const first = ids(await generate('listStations'));
    expect(first.length).toBeGreaterThan(0);
    expect(ids(await generate('listStations'))).toEqual(first);
  });
  it('runs no-review cases with verdicts, and lists and reads that run and a UI-started one', async () => {
    const ran = await tool<{ runId: string; counts: object; results: { verdict: string }[] }>('run_test_cases', await selection('listStations', 'listSessions'));
    expect(ran.runId).toMatch(/^run_[0-9a-f]{16}$/);
    expect(ran.results.map((r) => r.verdict)).toEqual(['passed', 'passed']);

    const generated = GenerateTestsResponseSchema.parse(
      await (await post('/tests/generate', { collectionId, operationId: ops['listStations'], categories: ['positive'], environmentId: envId })).json(),
    );
    const fromUi = TestRunDetailSchema.parse(await (await post('/tests/run', { collectionId, environmentId: envId, cases: generated.cases.slice(0, 1) })).json());

    const listed = await tool<{ runs: { runId: string }[] }>('list_runs');
    expect(listed.runs.map((r) => r.runId)).toEqual([fromUi.id, ran.runId]);
    expect((await tool<{ counts: object }>('get_run', { runId: ran.runId })).counts).toEqual(ran.counts);
  });
  it('never sends a case that needs review: it is listed in notRun and the target is not called for it', async () => {
    const gated = (await generate('getStation')).cases[0];
    expect(gated?.requiresReview).toBe(true);
    const input = await selection('listStations', 'getStation');
    hits = 0;
    const ran = await tool<{ notRun: { caseId: string }[]; results: unknown[] }>('run_test_cases', input);
    expect(ran.notRun.map((c) => c.caseId)).toEqual([gated?.caseId]);
    expect(ran.results).toHaveLength(1);
    expect(hits).toBe(1);
  });
  it('exports a spec for the no-review cases without executing anything', async () => {
    const input = await selection('listStations', 'getStation');
    hits = 0;
    const out = await tool<{ filename: string; source: string; cases: unknown[]; notExported: unknown[] }>('export_playwright', input);
    expect(out.filename).toMatch(/\.spec\.ts$/);
    expect(out.source.length).toBeGreaterThan(0);
    expect(out.cases).toHaveLength(1);
    expect(out.notExported).toHaveLength(1);
    expect(hits).toBe(0);
  });
  it('exports every no-review case of the fixture across operations and categories', async () => {
    const selections = [];
    let total = 0;
    for (const name of Object.keys(ops)) {
      const categories = ['positive', 'negative', 'boundary', 'pairwise'];
      const listed = await tool<Listed>('generate_test_cases', { collectionId, operationId: ops[name], categories, environmentId: envId });
      const caseIds = listed.cases.filter((c) => !c.requiresReview).map((c) => c.caseId).slice(0, 20 - total);
      total += caseIds.length;
      if (caseIds.length > 0) selections.push({ operationId: ops[name], categories, caseIds });
    }
    const out = await tool<{ source: string; cases: unknown[] }>('export_playwright', { collectionId, environmentId: envId, selections });
    expect(out.cases).toHaveLength(total);
  });
  it('sends every request to 127.0.0.1', () => {
    expect(requested.length).toBeGreaterThan(10);
    for (const url of requested) expect(new URL(url).hostname).toBe('127.0.0.1');
  });
});

describe('MCP against an authenticated Studio: authorization applies and no credential is used or returned', () => {
  const password = randomBytes(16).toString('hex');
  const env = { FALLBACK_AUTH_USERNAME: 'mcp-user', FALLBACK_AUTH_PASSWORD: password };
  const upstream: { method: string; path: string; authorization: string | undefined }[] = [];
  const outputs: string[] = [];
  const writeSpec = JSON.stringify({
    openapi: '3.0.3',
    info: { title: 'Write demo (synthetic)', version: '1' },
    paths: { '/things': { post: { operationId: 'createThing', responses: { '201': { description: 'created' } } } } },
  });
  let api: TestServer;
  let authStudio: TestServer;
  let client: Client;

  const send = (path: string, body: unknown) =>
    realFetch(`${authStudio.baseUrl}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const load = async (content: string) =>
    ImportResponseSchema.parse(await (await send('/openapi/import', { source: 'file', filename: 'x.json', content })).json()).collection;
  async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const res = await client.callTool({ name, arguments: args });
    outputs.push(JSON.stringify(res));
    expect(res.isError, JSON.stringify(res.content)).not.toBe(true);
    return res.structuredContent as T;
  }

  beforeAll(async () => {
    const recorded = express();
    recorded.use((req, _res, next) => {
      upstream.push({ method: req.method, path: req.path, authorization: req.headers.authorization });
      next();
    });
    recorded.use(createFallbackApp({ auth: { username: env.FALLBACK_AUTH_USERNAME, password } }));
    api = await startTestServer(recorded);
    const registry: TargetConfig[] = [
      {
        id: envId,
        label: 'Fallback',
        status: 'enabled',
        verification: 'synthetic-fallback',
        origin: api.baseUrl,
        allowedMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        allowPrivateNetwork: true,
      },
    ];
    const fileConfig = loadAuthConfig(fileURLToPath(new URL('../../fixtures/fallback/auth-config.fallback.json', import.meta.url)), registry, env);
    // The anonymous write is permitted by rule, so only the missing confirmation can stop it.
    const authConfig = {
      ...fileConfig,
      rules: [
        ...fileConfig.rules,
        {
          id: 'mcp-anonymous-write',
          environmentId: envId,
          api: { title: 'Write demo (synthetic)', version: '1' },
          operations: [{ method: 'POST' as const, path: '/things' }],
          credentialRefs: ['anonymous'],
          note: 'test setup',
        },
      ],
    };
    authStudio = await startTestServer(createApp({ config: { host: '127.0.0.1', port: 0, chargeDemoEnabled: false }, registry, specSources: [], authConfig, env }));
    const server = createStudioMcpServer({ client: createStudioClient({ baseUrl: authStudio.baseUrl }) });
    client = new Client({ name: 'e2e-auth', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
  });
  afterAll(async () => {
    await client.close();
    await Promise.all([api.close(), authStudio.close()]);
  });

  it('refuses a state-changing case without confirmation and never calls the target', async () => {
    const collection = await load(writeSpec);
    const operationId = collection.operations[0]?.id ?? '';
    const listed = await call<Listed>('generate_test_cases', { collectionId: collection.id, operationId, categories: ['positive'], environmentId: envId });
    expect(listed.cases[0]?.requiresReview).toBe(false);
    upstream.length = 0;
    const ran = await call<{ results: { verdict: string; errorCode?: string }[] }>('run_test_cases', {
      collectionId: collection.id,
      environmentId: envId,
      selections: [{ operationId, categories: ['positive'], caseIds: [listed.cases[0]?.caseId] }],
    });
    expect(ran.results).toMatchObject([{ errorCode: 'CONFIRMATION_REQUIRED' }]);
    expect(upstream).toEqual([]);
  });

  it('sends no credential and returns no token or password after the operator authenticated', async () => {
    const collection = await load(readFileSync(new URL('../../fixtures/fallback/auth-crud.openapi.json', import.meta.url), 'utf8'));
    const signedIn = await send('/auth/authenticate', { profileId: 'fallback-token', collectionId: collection.id });
    expect(signedIn.status).toBe(200);
    upstream.length = 0;

    await call('list_operations', { collectionId: collection.id });
    await call('list_environments', {});
    const categories = ['positive'];
    let ran = 0;
    for (const operation of collection.operations) {
      const listed = await call<Listed>('generate_test_cases', { collectionId: collection.id, operationId: operation.id, categories, environmentId: envId });
      const caseIds = listed.cases.filter((c) => !c.requiresReview).map((c) => c.caseId);
      if (operation.requiresAuth) expect(caseIds).toEqual([]);
      if (caseIds.length === 0) continue;
      const selections = { collectionId: collection.id, environmentId: envId, selections: [{ operationId: operation.id, categories, caseIds }] };
      const run = await call<{ runId: string }>('run_test_cases', selections);
      await call('get_run', { runId: run.runId });
      await call('export_playwright', selections);
      ran += 1;
    }
    await call('list_runs', {});

    expect(ran).toBeGreaterThan(0);
    expect(upstream.length).toBeGreaterThan(0);
    for (const hit of upstream) expect(hit).toMatchObject({ method: 'GET', authorization: undefined });
    const text = outputs.join('\n');
    // The fallback issues 64-hex tokens. (The exported source names `access_token` in its redaction key list.)
    expect(text).not.toMatch(/[0-9a-f]{64}/);
    expect(text).not.toMatch(/Bearer\s+[0-9a-f]{16,}/i);
    expect(text).not.toContain(password);
  });
});
