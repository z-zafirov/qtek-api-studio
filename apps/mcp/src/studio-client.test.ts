import type { TestCase } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { MAX_STUDIO_RESPONSE_BYTES, createStudioClient, type StudioClient } from './studio-client.js';

const BASE = 'http://127.0.0.1:3001';
const testCase: TestCase = {
  id: 'tc_1',
  operationId: 'op',
  category: 'positive',
  request: { operationId: 'op', environmentId: 'e', pathParams: {}, queryParams: {}, headers: {} },
  assertions: [{ type: 'status', expected: 200 }],
  requiresReview: false,
  rationale: 'r',
};

interface Call {
  url: string;
  init: RequestInit;
}
function fake(respond: () => Response | Promise<Response>): { client: StudioClient; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return respond();
  }) as typeof fetch;
  return { client: createStudioClient({ baseUrl: BASE, fetchImpl }), calls };
}
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
const run = { collectionId: 'c', environmentId: 'e', cases: [testCase] };

describe('createStudioClient requests', () => {
  it.each<[string, (c: StudioClient) => Promise<unknown>, string, string]>([
    ['health', (c) => c.health(), 'GET', '/api/health'],
    ['listCollections', (c) => c.listCollections(), 'GET', '/api/collections'],
    ['getCollection', (c) => c.getCollection('a/b ?'), 'GET', '/api/collections/a%2Fb%20%3F'],
    ['listEnvironments', (c) => c.listEnvironments(), 'GET', '/api/environments'],
    ['generateTests', (c) => c.generateTests({ collectionId: 'c', operationId: 'o', categories: ['positive'], environmentId: 'e' }), 'POST', '/api/tests/generate'],
    ['runTests', (c) => c.runTests(run), 'POST', '/api/tests/run'],
    ['listRuns', (c) => c.listRuns(), 'GET', '/api/runs'],
    ['getRun', (c) => c.getRun('run_a/b'), 'GET', '/api/runs/run_a%2Fb'],
    ['exportPlaywright', (c) => c.exportPlaywright(run), 'POST', '/api/export/playwright'],
  ])('%s uses the right method and path and refuses redirects', async (_name, invoke, method, path) => {
    const { client, calls } = fake(() => json({}));
    await invoke(client);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE}${path}`);
    expect(calls[0]?.init.method).toBe(method);
    expect(calls[0]?.init.redirect).toBe('error');
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(['runTests', 'exportPlaywright'] as const)('%s never sends a review flag, even if the input carries one', async (name) => {
    const { client, calls } = fake(() => json({}));
    await client[name]({ ...run, cases: [{ ...testCase, reviewed: true } as TestCase], reviewed: true } as never);
    const body = JSON.parse(String(calls[0]?.init.body)) as { cases: object[] };
    expect(Object.keys(body)).toEqual(['collectionId', 'environmentId', 'cases']);
    expect(Object.keys(body.cases[0] ?? {})).not.toContain('reviewed');
  });
});

describe('createStudioClient results', () => {
  it('returns parsed data', async () => {
    const { client } = fake(() => json({ runs: [], storage: 'in-memory' }));
    expect(await client.listRuns()).toEqual({ ok: true, data: { runs: [], storage: 'in-memory' } });
  });
  it('maps an ErrorEnvelope to code and message', async () => {
    const { client } = fake(() => json({ error: { code: 'RUN_IN_PROGRESS', message: 'busy' } }, 409));
    expect(await client.listRuns()).toEqual({ ok: false, error: { code: 'RUN_IN_PROGRESS', message: 'busy' } });
  });
  it.each([json({ oops: true }, 500), new Response('<html>', { status: 500 })])('a malformed error body → BAD_RESPONSE with the status', async (res) => {
    const { client } = fake(() => res);
    expect(await client.listRuns()).toEqual({ ok: false, error: { code: 'BAD_RESPONSE', message: 'Studio returned HTTP 500' } });
  });
  it.each([json({ runs: 'no' }), new Response('not json')])('an unexpected 200 → BAD_RESPONSE', async (res) => {
    const { client } = fake(() => res);
    expect(await client.listRuns()).toMatchObject({ ok: false, error: { code: 'BAD_RESPONSE' } });
  });
  it('a thrown fetch → STUDIO_UNREACHABLE with the start hint', async () => {
    const { client } = fake(() => {
      throw new TypeError('ECONNREFUSED');
    });
    expect(await client.health()).toEqual({
      ok: false,
      error: { code: 'STUDIO_UNREACHABLE', message: `Qtek API Studio is not reachable at ${BASE}. Start it with npm run dev.` },
    });
  });
  it('refuses a body over the cap', async () => {
    const { client } = fake(() => new Response('x'.repeat(MAX_STUDIO_RESPONSE_BYTES + 1)));
    expect(await client.listRuns()).toMatchObject({ ok: false, error: { code: 'RESPONSE_TOO_LARGE' } });
  });
});
