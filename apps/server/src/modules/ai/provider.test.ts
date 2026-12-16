import type { AiContext, TargetConfig } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { createMockProvider, resolveAiProvider } from './provider.js';

const coverage: AiContext = {
  kind: 'coverage-suggestions',
  environmentId: 'charge-fallback',
  operation: {
    operationId: 'getStation',
    method: 'GET',
    path: '/stations/{id}',
    requiresAuth: false,
    hasRequestBody: false,
    parameters: [
      { name: 'id', in: 'path', required: true, constraints: { type: 'integer', minimum: 5, maximum: 90 } },
      { name: 'kind', in: 'query', required: true, constraints: { enum: ['ac', 'dc'] } },
      { name: 'note', in: 'query', required: true, constraints: { type: 'string' } },
      { name: 'optional', in: 'query', required: false, constraints: { type: 'integer' } },
    ],
    documentedStatusCodes: [200, 404, 201, 202, 204],
  },
};
const failure: AiContext = {
  kind: 'failure-analysis',
  operation: { method: 'GET', path: '/stations' },
  result: {
    testCaseId: 'tc_1',
    category: 'positive',
    verdict: 'failed',
    statusCode: 500,
    intentionalFailure: false,
    assertions: [
      { type: 'status', passed: false, message: 'expected 200 got 500' },
      { type: 'schema', passed: true },
    ],
  },
};
const signal = new AbortController().signal;
const mock = createMockProvider();
const run = async (context: AiContext) => (await mock.complete({ action: context.kind, context }, signal)) as {
  summary: string;
  suggestions: string[];
  proposedTests?: { id: string; request: { pathParams: Record<string, string>; queryParams: Record<string, string>; headers: object }; assertions: unknown[]; rationale: string }[];
};

describe('resolveAiProvider', () => {
  const verified: TargetConfig = { id: 'ai-x', label: 'x', status: 'enabled', verification: 'verified', origin: 'https://ai.example.test', allowedMethods: ['POST'] };
  it('disabled → disabled; mock → the mock provider', () => {
    expect(resolveAiProvider('disabled', [])).toEqual({ kind: 'disabled' });
    const ready = resolveAiProvider('mock', []);
    expect(ready.kind).toBe('ready');
    expect(ready.kind === 'ready' && ready.provider).toMatchObject({ mode: 'mock', id: 'mock' });
  });
  it('refuses live with an empty registry and still refuses it with an approved entry (no factory exists)', () => {
    expect(resolveAiProvider('live', [])).toMatchObject({ kind: 'refused' });
    const withEntry = resolveAiProvider('live', [verified]);
    expect(withEntry.kind).toBe('refused');
    expect(withEntry.kind === 'refused' && withEntry.reason).toMatch(/no provider factory/i);
  });
});

describe('mock provider', () => {
  it('is deterministic and context-derived', async () => {
    expect(await run(coverage)).toEqual(await run(coverage));
    const other = { ...coverage, operation: { ...coverage.operation, documentedStatusCodes: [200] } } as AiContext;
    expect(await run(other)).not.toEqual(await run(coverage));
  });
  it('proposes at most 3 ascending 2xx cases with every path and required query parameter filled', async () => {
    const out = await run(coverage);
    const proposals = out.proposedTests ?? [];
    expect(proposals.map((p) => p.assertions)).toEqual([[{ type: 'status', expected: 200 }], [{ type: 'status', expected: 201 }], [{ type: 'status', expected: 202 }]]);
    expect(proposals[0]?.request).toMatchObject({ pathParams: { id: '5' }, queryParams: { kind: 'ac', note: 'mock' }, headers: {} });
  });
  it('proposes nothing and says so when the operation has a request body', async () => {
    const withBody = { ...coverage, operation: { ...coverage.operation, hasRequestBody: true } } as AiContext;
    const out = await run(withBody);
    expect(out.proposedTests).toEqual([]);
    expect(out.suggestions.some((s) => s.includes('request body'))).toBe(true);
  });
  it('labels every line MOCK', async () => {
    for (const context of [coverage, failure]) {
      const out = await run(context);
      expect(out.summary.startsWith('MOCK')).toBe(true);
      for (const s of out.suggestions) expect(s.startsWith('MOCK')).toBe(true);
      for (const p of out.proposedTests ?? []) expect(p.rationale.startsWith('MOCK')).toBe(true);
    }
    expect((await run(coverage)).suggestions.some((s) => s.includes('query.kind'))).toBe(true);
    expect((await run(coverage)).suggestions).toContain('MOCK: documented status codes: 200, 404, 201, 202, 204');
  });
  it('analyses a failure from the context only and proposes no tests', async () => {
    const out = await run(failure);
    expect(out.summary).toBe('MOCK analysis of GET /stations: verdict failed; 1 of 2 assertions failed (status)');
    expect(out.suggestions).toContain('MOCK: Compare the observed status with the documented status codes');
    expect(out.proposedTests ?? []).toEqual([]);
    const denied = { ...failure, result: { ...failure.result, verdict: 'error', errorClassification: 'DESTINATION_DENIED', assertions: [] } } as AiContext;
    expect((await run(denied)).suggestions).toContain('MOCK: The target policy refused the request; check the environment allowlist');
  });
});
