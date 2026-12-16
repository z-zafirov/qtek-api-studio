import { describe, expect, it } from 'vitest';
import {
  AI_MAX_PROPOSALS,
  AI_MAX_SUMMARY_LENGTH,
  AiAssistRequestSchema,
  AiAssistResponseSchema,
  AiContextSchema,
  AiParameterContextSchema,
  AiProposedTestSchema,
  AiStatusResponseSchema,
} from './ai.js';
import { TestCaseSchema } from './domain.js';

const coverageContext = {
  kind: 'coverage-suggestions',
  environmentId: 'charge-fallback',
  operation: {
    operationId: 'op1',
    method: 'GET',
    path: '/stations',
    requiresAuth: false,
    hasRequestBody: false,
    parameters: [{ name: 'limit', in: 'query', required: false, constraints: { type: 'integer', minimum: 1 } }],
    documentedStatusCodes: [200],
  },
};
const proposal = {
  id: 'ai_0123456789abcdef',
  operationId: 'op1',
  category: 'positive',
  request: { operationId: 'op1', environmentId: 'charge-fallback', pathParams: {}, queryParams: {}, headers: {} },
  assertions: [{ type: 'status', expected: 200 }],
  requiresReview: true,
  rationale: 'MOCK: x',
};
const response = (over: Record<string, unknown> = {}) => ({
  action: 'coverage-suggestions',
  mode: 'mock',
  label: 'MOCK',
  context: coverageContext,
  summary: 'MOCK summary',
  suggestions: [],
  proposedTests: [],
  rejected: [],
  ...over,
});

describe('AiAssistRequestSchema', () => {
  const failure = { action: 'failure-analysis', runId: 'run_0123456789abcdef', testCaseId: 'tc_1' };
  const coverage = { action: 'coverage-suggestions', collectionId: 'c', operationId: 'o', environmentId: 'e' };
  it('accepts both actions', () => {
    expect(AiAssistRequestSchema.safeParse(failure).success).toBe(true);
    expect(AiAssistRequestSchema.safeParse(coverage).success).toBe(true);
  });
  it('rejects an extra key, an unknown action and a malformed run id', () => {
    expect(AiAssistRequestSchema.safeParse({ ...failure, context: {} }).success).toBe(false);
    expect(AiAssistRequestSchema.safeParse({ ...coverage, headers: {} }).success).toBe(false);
    expect(AiAssistRequestSchema.safeParse({ ...coverage, action: 'chat' }).success).toBe(false);
    expect(AiAssistRequestSchema.safeParse({ ...failure, runId: 'nope' }).success).toBe(false);
  });
});

describe('AiContextSchema (allowlist)', () => {
  it('accepts the coverage context', () => {
    expect(AiContextSchema.safeParse(coverageContext).success).toBe(true);
  });
  it.each(['headers', 'body', 'example', 'description'])('rejects a %s key on the operation', (key) => {
    const bad = { ...coverageContext, operation: { ...coverageContext.operation, [key]: 'x' } };
    expect(AiContextSchema.safeParse(bad).success).toBe(false);
  });
  it('rejects header and cookie parameters', () => {
    for (const location of ['header', 'cookie']) {
      expect(AiParameterContextSchema.safeParse({ name: 'x', in: location, required: false, constraints: {} }).success).toBe(false);
    }
  });
  it('rejects an example under constraints', () => {
    expect(AiParameterContextSchema.safeParse({ name: 'x', in: 'query', required: false, constraints: { example: 'x' } }).success).toBe(false);
  });
  it('accepts a failure-analysis context and rejects evidence on it', () => {
    const failure = {
      kind: 'failure-analysis',
      operation: { method: 'GET', path: '/stations' },
      result: { testCaseId: 'tc_1', category: 'positive', verdict: 'failed', statusCode: 500, intentionalFailure: false, assertions: [{ type: 'status', passed: false, message: 'm' }] },
    };
    expect(AiContextSchema.safeParse(failure).success).toBe(true);
    expect(AiContextSchema.safeParse({ ...failure, result: { ...failure.result, evidence: {} } }).success).toBe(false);
  });
});

describe('AiProposedTestSchema', () => {
  it('requires requiresReview:true and still parses as a TestCase', () => {
    expect(AiProposedTestSchema.safeParse({ ...proposal, requiresReview: false }).success).toBe(false);
    const parsed = AiProposedTestSchema.parse(proposal);
    expect(TestCaseSchema.safeParse(parsed).success).toBe(true);
  });
});

describe('AiAssistResponseSchema bounds', () => {
  it('accepts a minimal response', () => {
    expect(AiAssistResponseSchema.safeParse(response()).success).toBe(true);
  });
  it('rejects more proposals than the bound and an over-long summary', () => {
    expect(AiAssistResponseSchema.safeParse(response({ proposedTests: Array.from({ length: AI_MAX_PROPOSALS + 1 }, () => proposal) })).success).toBe(false);
    expect(AiAssistResponseSchema.safeParse(response({ summary: 'x'.repeat(AI_MAX_SUMMARY_LENGTH + 1) })).success).toBe(false);
  });
  it('rejects the DISABLED label: a response is only produced by mock or live', () => {
    expect(AiAssistResponseSchema.safeParse(response({ label: 'DISABLED' })).success).toBe(false);
  });
});

describe('AiStatusResponseSchema', () => {
  it('accepts the disabled status', () => {
    expect(
      AiStatusResponseSchema.safeParse({ mode: 'disabled', label: 'DISABLED', available: false, provider: null, actions: [], limitations: ['x'] }).success,
    ).toBe(true);
  });
});
