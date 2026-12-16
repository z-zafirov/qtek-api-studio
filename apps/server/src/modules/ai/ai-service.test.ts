import { ApiCollectionSchema, type ApiCollection, type ApiOperation, type TargetConfig, type TestRunDetail } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import { createAiService, type AiService } from './index.js';
import { resolveAiProvider, type AiProvider, type ResolvedAiProvider } from './provider.js';
import { createProposalStore } from './proposal-store.js';

const supported = { style: 'form', explode: true, supported: true };
const collection: ApiCollection = ApiCollectionSchema.parse({
  id: 'c1',
  title: 'Items',
  version: '1',
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
  declaredServers: [],
  tags: [],
  securitySchemes: [],
  operations: [
    {
      id: 'getItem',
      method: 'GET',
      path: '/items/{id}',
      summary: 'Get an item',
      parameters: [
        { name: 'id', in: 'path', required: true, serialization: supported, schema: { type: 'integer', minimum: 1 } },
        { name: 'limit', in: 'query', required: false, serialization: supported, schema: { type: 'integer', maximum: 50 } },
      ],
      responses: { '200': { statusCode: '200', content: {} }, '404': { statusCode: '404', content: {} } },
    },
  ],
});
const registry: TargetConfig[] = [{ id: 'env1', label: 'Env', status: 'enabled', verification: 'synthetic-fallback', origin: 'http://127.0.0.1:4010', allowedMethods: ['GET'], allowPrivateNetwork: true }];
const result = (over: Record<string, unknown>) => ({
  testCaseId: 'tc_failed',
  operationId: 'getItem',
  verdict: 'failed',
  statusCode: 500,
  durationMs: 1,
  assertionResults: [{ type: 'status', passed: false, message: 'Expected status 200, got 500' }],
  category: 'positive',
  method: 'GET',
  path: '/items/{id}',
  reviewed: true,
  intentionalFailure: false,
  ...over,
});
const run = {
  id: 'run_0123456789abcdef',
  collectionId: 'c1',
  environmentId: 'env1',
  results: [result({}), result({ testCaseId: 'tc_passed', verdict: 'passed' })],
} as unknown as TestRunDetail;

const coverageReq = { action: 'coverage-suggestions', collectionId: 'c1', operationId: 'getItem', environmentId: 'env1' } as const;
const failureReq = { action: 'failure-analysis', runId: run.id, testCaseId: 'tc_failed' } as const;

const providerOf = (complete: AiProvider['complete'], mode: 'mock' | 'live' = 'mock'): AiProvider => ({ mode, id: 'spy', label: 'Spy', complete });
function setup(provider: ResolvedAiProvider, extra: { timeoutMs?: number } = {}) {
  const proposals = createProposalStore();
  const ai: AiService = createAiService({
    mode: provider.kind === 'ready' ? provider.provider.mode : provider.kind === 'refused' ? 'live' : 'disabled',
    provider,
    collections: { findOperation: (c, o) => (c === 'c1' && o === 'getItem' ? { collection, operation: collection.operations[0] as ApiOperation } : undefined) },
    runs: { getRun: (id) => (id === run.id ? run : undefined) },
    registry,
    proposals,
    ...extra,
  });
  return { ai, proposals };
}
const ready = (complete: AiProvider['complete'], mode: 'mock' | 'live' = 'mock'): ResolvedAiProvider => ({ kind: 'ready', provider: providerOf(complete, mode) });
async function rejection(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}
const validProposal = (over: Record<string, unknown> = {}) => ({
  id: 'tc_forged',
  operationId: 'getItem',
  category: 'positive',
  request: { operationId: 'getItem', environmentId: 'env1', pathParams: { id: '1' }, queryParams: {}, headers: {} },
  assertions: [{ type: 'status', expected: 200 }],
  requiresReview: false,
  rationale: 'covers the happy path',
  ...over,
});

describe('disabled and refused modes', () => {
  it('disabled: assist throws 503 AI_DISABLED, calls nothing, and the preview still works', async () => {
    const { ai } = setup({ kind: 'disabled' });
    const err = await rejection(ai.assist(coverageReq));
    expect([err.status, err.code]).toEqual([503, 'AI_DISABLED']);
    expect(ai.preview(coverageReq)).toMatchObject({ mode: 'disabled', label: 'DISABLED', context: { kind: 'coverage-suggestions' } });
    expect(ai.status()).toMatchObject({ mode: 'disabled', label: 'DISABLED', available: false, provider: null });
  });
  it('refused live: 503 AI_UNAVAILABLE, no provider exists to call', async () => {
    const { ai } = setup(resolveAiProvider('live', []));
    const err = await rejection(ai.assist(coverageReq));
    expect([err.status, err.code]).toEqual([503, 'AI_UNAVAILABLE']);
    expect(ai.status()).toMatchObject({ mode: 'live', label: 'LIVE', available: false });
    expect(ai.status().limitations.join(' ')).toContain('live mode is refused');
  });
});

describe('provider failures fail closed', () => {
  it.each([
    ['rejects', () => Promise.reject(new Error('boom: secret'))],
    ['throws synchronously', () => {
      throw new Error('sync boom');
    }],
    ['never settles', () => new Promise<unknown>(() => undefined)],
  ])('a provider that %s gives 503 AI_UNAVAILABLE with no mock output', async (_name, complete) => {
    const { ai, proposals } = setup(ready(complete), { timeoutMs: 50 });
    const err = await rejection(ai.assist(coverageReq));
    expect([err.status, err.code, err.message]).toEqual([503, 'AI_UNAVAILABLE', 'The AI provider is unavailable. Nothing was generated and no fallback was used.']);
    expect(JSON.stringify(err)).not.toContain('secret');
    expect(err.details).toBeUndefined();
    expect(proposals.lookup('ai_anything')).toBeUndefined();
  });
  it('passes an AbortSignal that fires at the timeout', async () => {
    let signal: AbortSignal | undefined;
    const { ai } = setup(ready((_req, s) => ((signal = s), new Promise<unknown>(() => undefined))), { timeoutMs: 20 });
    await rejection(ai.assist(coverageReq));
    expect(signal?.aborted).toBe(true);
  });
});

describe('provider output is validated', () => {
  it.each([
    ['not an object', 'text'],
    ['no summary', { suggestions: [] }],
    ['an extra key', { summary: 's', suggestions: [], proposedTests: [], extra: 1 }],
    ['11 proposals', { summary: 's', suggestions: [], proposedTests: Array.from({ length: 11 }, () => validProposal()) }],
  ])('%s → 502 AI_OUTPUT_INVALID, nothing stored', async (_name, output) => {
    const { ai } = setup(ready(() => Promise.resolve(output)));
    const err = await rejection(ai.assist(coverageReq));
    expect([err.status, err.code]).toEqual([502, 'AI_OUTPUT_INVALID']);
    expect(err.details?.length ?? 0).toBeLessThanOrEqual(20);
  });

  it('rejects each invalid proposal with its reason and saves only the valid one', async () => {
    const bad = [
      validProposal({ operationId: 'other', request: { ...validProposal().request, operationId: 'other' } }),
      validProposal({ request: { ...validProposal().request, environmentId: 'other-env' } }),
      validProposal({ request: { ...validProposal().request, credentialRef: 'ref1' } }),
      validProposal({ request: { ...validProposal().request, headers: { Authorization: 'x' } } }),
      validProposal({ assertions: [] }),
      { not: 'a test case' },
      validProposal({ request: { ...validProposal().request, queryParams: { undeclared: '1' } } }),
    ];
    const { ai, proposals } = setup(ready(() => Promise.resolve({ summary: 's', suggestions: ['one'], proposedTests: [...bad, validProposal()] })));
    const out = await ai.assist(coverageReq);
    expect(out.proposedTests).toHaveLength(1);
    expect(out.rejected.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const reasons = out.rejected.map((r) => r.reason);
    for (const [i, part] of ['different operation', 'different environment', 'credentials', 'headers', 'no assertions', 'Not a valid TestCase', 'refused by policy'].entries()) {
      expect(reasons[i], `proposal ${i}`).toContain(part);
    }
    expect(proposals.lookup(out.proposedTests[0]?.id ?? '')).toMatchObject({ collectionId: 'c1' });
    expect(out.rejected).toHaveLength(7);
  });

  it('forces requiresReview, an ai_ id derived from the content, and the MOCK label', async () => {
    const { ai, proposals } = setup(ready(() => Promise.resolve({ summary: 'plain', suggestions: [], proposedTests: [validProposal()] })));
    const out = await ai.assist(coverageReq);
    const [only] = out.proposedTests;
    expect(only).toMatchObject({ requiresReview: true, rationale: 'MOCK: covers the happy path' });
    expect(only?.id).toMatch(/^ai_[0-9a-f]{16}$/);
    expect(out).toMatchObject({ mode: 'mock', label: 'MOCK', summary: 'MOCK: plain' });
    expect(proposals.lookup(only?.id ?? '')?.testCase).toEqual(only);
    const again = await setup(ready(() => Promise.resolve({ summary: 's', suggestions: [], proposedTests: [validProposal({ id: 'tc_other' })] }))).ai.assist(coverageReq);
    expect(again.proposedTests[0]?.id).toBe(only?.id);
  });

  it('rejects a duplicate proposal and labels a live provider AI (live)', async () => {
    const { ai } = setup(ready(() => Promise.resolve({ summary: 's', suggestions: [], proposedTests: [validProposal(), validProposal()] }), 'live'));
    const out = await ai.assist(coverageReq);
    expect(out.proposedTests).toHaveLength(1);
    expect(out.rejected[0]?.reason).toContain('Duplicate');
    expect(out).toMatchObject({ mode: 'live', label: 'LIVE', summary: 'AI (live): s' });
    expect(out.proposedTests[0]?.rationale.startsWith('AI (live): ')).toBe(true);
  });

  it('failure analysis can never propose tests', async () => {
    const { ai, proposals } = setup(ready(() => Promise.resolve({ summary: 'MOCK s', suggestions: [], proposedTests: [validProposal()] })));
    const out = await ai.assist(failureReq);
    expect(out.proposedTests).toEqual([]);
    expect(out.rejected).toEqual([{ index: 0, reason: 'Failure analysis cannot propose tests' }]);
    expect(proposals.lookup('ai_x')).toBeUndefined();
  });

  it('end to end with the mock provider: proposals are valid, deterministic and need review', async () => {
    const { ai } = setup(resolveAiProvider('mock', []));
    const first = await ai.assist(coverageReq);
    expect(first.rejected).toEqual([]);
    expect(first.proposedTests.length).toBeGreaterThan(0);
    expect(first.proposedTests.every((p) => p.requiresReview && p.id.startsWith('ai_') && p.rationale.startsWith('MOCK'))).toBe(true);
    expect(await ai.assist(coverageReq)).toEqual(first);
    expect(first.context).toEqual(ai.preview(coverageReq).context);
  });
});

describe('preconditions and status', () => {
  it('failure analysis needs a failed or error result; unknown ids are 404; an unknown environment is 400', async () => {
    const { ai } = setup(resolveAiProvider('mock', []));
    const passed = await rejection(ai.assist({ ...failureReq, testCaseId: 'tc_passed' }));
    expect([passed.status, passed.code, passed.details?.[0]?.path]).toEqual([400, 'VALIDATION_FAILED', 'testCaseId']);
    expect((await rejection(ai.assist({ ...failureReq, runId: 'run_ffffffffffffffff' }))).status).toBe(404);
    expect((await rejection(ai.assist({ ...failureReq, testCaseId: 'nope' }))).status).toBe(404);
    expect((await rejection(ai.assist({ ...coverageReq, operationId: 'ghost' }))).status).toBe(404);
    const env = await rejection(ai.assist({ ...coverageReq, environmentId: 'ghost' }));
    expect([env.status, env.code]).toEqual([400, 'UNKNOWN_ENVIRONMENT']);
  });
  it('status reports the provider actual mode and label', () => {
    expect(setup(resolveAiProvider('mock', [])).ai.status()).toMatchObject({ mode: 'mock', label: 'MOCK', available: true, provider: { id: 'mock' }, actions: ['failure-analysis', 'coverage-suggestions'] });
    expect(setup(ready(() => Promise.resolve({}), 'live')).ai.status()).toMatchObject({ mode: 'live', label: 'LIVE' });
  });
});
