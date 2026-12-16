import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { GenerateTestsResponse, TestCase, TestRunDetail } from '@studio/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UNTRUSTED_NOTICE } from './sanitize.js';
import { createStudioMcpServer } from './server.js';
import type { McpRunRequest, StudioClient } from './studio-client.js';
import { STUDIO_TOOL_NAMES } from './tools.js';
import { APP_VERSION } from './version.js';

const testCase = (id: string, requiresReview = false, rationale = `why ${id}`): TestCase => ({
  id,
  operationId: 'op',
  category: 'positive',
  request: { operationId: 'op', environmentId: 'e', pathParams: {}, queryParams: {}, headers: {} },
  assertions: [],
  requiresReview,
  rationale,
});
const run = {
  id: 'run_0123456789abcdef',
  status: 'completed',
  collectionId: 'c',
  environmentId: 'e',
  passed: 1,
  failed: 0,
  errors: 0,
  skipped: 0,
  durationMs: 1,
  results: [],
  report: { passRate: { value: 1 } },
} as unknown as TestRunDetail;

function fakeClient(over: Partial<StudioClient> = {}, cases: TestCase[] = [testCase('plain'), testCase('gated', true)]) {
  const runs: McpRunRequest[] = [];
  const client = {
    baseUrl: 'http://127.0.0.1:3001',
    health: async () => ({ ok: true, data: { service: 'secure-ai-api-test-studio', version: '0.1.0', modes: { dataSource: 'fallback' } } }),
    generateTests: async () => ({ ok: true, data: { cases } as unknown as GenerateTestsResponse }),
    runTests: async (req: McpRunRequest) => {
      runs.push(req);
      return { ok: true, data: run };
    },
    listRuns: async () => ({ ok: true, data: { runs: [] } }),
    getRun: async () => ({ ok: true, data: run }),
    ...over,
  } as unknown as StudioClient;
  return { client, runs };
}

async function connect(client: StudioClient) {
  const server = createStudioMcpServer({ client });
  const mcp = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), mcp.connect(b)]);
  const callTool = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await mcp.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]?.text ?? '';
    return { isError: res.isError === true, text, data: res.structuredContent as Record<string, unknown> | undefined };
  };
  return { mcp, callTool };
}

const select = (...caseIds: string[]) => ({ collectionId: 'c', environmentId: 'e', selections: [{ operationId: 'op', categories: ['positive'], caseIds }] });

describe('tool surface', () => {
  it('lists exactly the nine tools', async () => {
    const { mcp } = await connect(fakeClient().client);
    expect((await mcp.listTools()).tools.map((t) => t.name).sort()).toEqual([...STUDIO_TOOL_NAMES].sort());
  });
  it('no input accepts anything outside the allowlist', async () => {
    const { mcp } = await connect(fakeClient().client);
    const allowed = ['collectionId', 'environmentId', 'operationId', 'categories', 'selections', 'caseIds', 'runId'];
    const names = (schema: unknown): string[] => {
      if (typeof schema !== 'object' || schema === null) return [];
      const own = Object.keys((schema as { properties?: object }).properties ?? {});
      return [...own, ...Object.values(schema).flatMap(names)];
    };
    for (const tool of (await mcp.listTools()).tools) {
      for (const name of names(tool.inputSchema)) expect(allowed, `${tool.name}.${name}`).toContain(name);
      expect(JSON.stringify(tool.inputSchema), tool.name).not.toMatch(/reviewed|url|headers|credential|body|includeIntentionalFailure/i);
    }
  });
  it('marks only run_test_cases as not read-only', async () => {
    const { mcp } = await connect(fakeClient().client);
    for (const tool of (await mcp.listTools()).tools) expect(tool.annotations?.readOnlyHint, tool.name).toBe(tool.name !== 'run_test_cases');
  });
  it('rejects an unknown input key without calling the Studio', async () => {
    const { client, runs } = fakeClient();
    const { callTool } = await connect(client);
    expect((await callTool('run_test_cases', { ...select('plain'), reviewed: true })).isError).toBe(true);
    expect(runs).toHaveLength(0);
  });
  it('reports the package version', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
  });
});

describe('tool calls', () => {
  it('studio_status reports the data source and URL', async () => {
    const { callTool } = await connect(fakeClient().client);
    expect((await callTool('studio_status')).data).toEqual({ service: 'secure-ai-api-test-studio', version: '0.1.0', dataSource: 'fallback', studioUrl: 'http://127.0.0.1:3001' });
  });
  it('every success and Studio error starts with the untrusted-data notice', async () => {
    const { callTool } = await connect(fakeClient({ listCollections: async () => ({ ok: false, error: { code: 'STUDIO_UNREACHABLE', message: 'down' } }) }).client);
    expect((await callTool('list_runs')).text.startsWith(UNTRUSTED_NOTICE)).toBe(true);
    expect(await callTool('list_collections')).toMatchObject({ isError: true, text: `${UNTRUSTED_NOTICE}\nStudio error STUDIO_UNREACHABLE: down` });
  });
  it('run_test_cases sends only the plain cases and lists the others in notRun', async () => {
    const { client, runs } = fakeClient();
    const { callTool } = await connect(client);
    const out = await callTool('run_test_cases', select('plain', 'gated'));
    expect(runs[0]?.cases.map((c) => c.id)).toEqual(['plain']);
    expect(out.data).toMatchObject({ runId: run.id, notRun: [{ caseId: 'gated', reason: 'needs-human-review', rationale: 'why gated' }] });
  });
  it('all cases needing review → error and no run', async () => {
    const { client, runs } = fakeClient();
    const { callTool } = await connect(client);
    const out = await callTool('run_test_cases', select('gated'));
    expect(out.isError).toBe(true);
    expect(out.text).toContain('Every selected case needs human review; review and run them in the Studio UI.');
    expect(runs).toHaveLength(0);
  });
  it('unknown ids → error and no run', async () => {
    const { client, runs } = fakeClient();
    const { callTool } = await connect(client);
    const out = await callTool('run_test_cases', select('plain', 'nope'));
    expect(out.isError).toBe(true);
    expect(out.text).toContain('Unknown case ids: nope. Call generate_test_cases with the same operation and categories first.');
    expect(runs).toHaveLength(0);
  });
  it('RUN_IN_PROGRESS passes through as an error', async () => {
    const { callTool } = await connect(fakeClient({ runTests: async () => ({ ok: false, error: { code: 'RUN_IN_PROGRESS', message: 'busy' } }) }).client);
    const out = await callTool('run_test_cases', select('plain'));
    expect(out).toMatchObject({ isError: true });
    expect(out.text).toContain('Studio error RUN_IN_PROGRESS: busy');
  });
  it('an oversized result → Result too large', async () => {
    const many = Array.from({ length: 50 }, (_v, i) => testCase(`c${i}`, true, 'r'.repeat(5000)));
    const big = many.map((c) => ({ ...c, request: { ...c.request, queryParams: Object.fromEntries(Array.from({ length: 50 }, (_x, k) => [`q${k}`, 'v'.repeat(200)])) } }));
    const { callTool } = await connect(
      fakeClient({ generateTests: async () => ({ ok: true, data: { collectionId: 'c', operationId: 'op', environmentId: 'e', dataClass: 'synthetic', truncated: false, cases: big, warnings: [] } }) }).client,
    );
    const out = await callTool('generate_test_cases', { collectionId: 'c', operationId: 'op', categories: ['positive'], environmentId: 'e' });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('Result too large for Claude; narrow the request (fewer cases or one operation).');
  });
});
