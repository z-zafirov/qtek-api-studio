import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { GenerateTestsResponseSchema, ImportResponseSchema, TestRunDetailSchema, type TargetConfig } from '@studio/contracts';
import express from 'express';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStudioMcpServer } from '../../apps/mcp/src/server.js';
import { createStudioClient } from '../../apps/mcp/src/studio-client.js';
import { createApp } from '../../apps/server/src/app.js';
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
