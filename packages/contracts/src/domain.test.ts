import { describe, expect, it } from 'vitest';
import {
  ApiOperationSchema,
  ApiRequestSchema,
  AssertionSchema,
  CredentialRefSummarySchema,
  ExecuteRequestSchema,
  ExecutionResultSchema,
  ResolvedRequestSchema,
  TestCaseSchema,
  TestRunSchema,
} from './domain.js';
import { MAX_CASES_PER_OPERATION, GenerateTestsRequestSchema, GenerateTestsResponseSchema } from './test-design.js';

const request = {
  operationId: 'op',
  environmentId: 'charge-fallback',
  pathParams: {},
  queryParams: {},
  headers: {},
};

describe('domain schemas', () => {
  it('parses minimal valid samples', () => {
    expect(ApiOperationSchema.safeParse({ id: 'op', method: 'GET', path: '/x', parameters: [], responses: {} }).success).toBe(true);
    expect(ApiRequestSchema.safeParse(request).success).toBe(true);
    expect(
      TestCaseSchema.safeParse({
        id: 't',
        operationId: 'op',
        category: 'positive',
        request,
        assertions: [{ type: 'status', expected: 200 }],
        requiresReview: true,
        rationale: 'r',
      }).success,
    ).toBe(true);
    expect(TestRunSchema.safeParse({ id: 'r', results: [], passed: 0, failed: 0, errors: 0, skipped: 0 }).success).toBe(true);
  });
  it('rejects an assertion with an unknown type', () => {
    expect(AssertionSchema.safeParse({ type: 'magic' }).success).toBe(false);
  });
  it('rejects a value on CredentialRefSummary', () => {
    expect(CredentialRefSummarySchema.safeParse({ id: 'a', label: 'b' }).success).toBe(true);
    expect(CredentialRefSummarySchema.safeParse({ id: 'a', label: 'b', value: 's' }).success).toBe(false);
  });
});

describe('W1 domain extensions', () => {
  it('fills defaults on a legacy minimal operation', () => {
    const op = ApiOperationSchema.parse({
      id: 'op',
      method: 'GET',
      path: '/x',
      parameters: [{ name: 'a', in: 'query' }],
      responses: {},
    });
    expect(op.tags).toEqual([]);
    expect(op.requiresAuth).toBe(false);
    expect(op.parameters[0]).toMatchObject({ required: false, serialization: { supported: false } });
  });
  const exec = { ...request, collectionId: 'col_1' };
  it('parses an ExecuteRequest and rejects unknown keys', () => {
    expect(ExecuteRequestSchema.safeParse(exec).success).toBe(true);
    expect(ExecuteRequestSchema.safeParse({ ...exec, method: 'DELETE' }).success).toBe(false);
  });
  it('enforces ExecuteRequest limits', () => {
    const many = (n: number): Record<string, string> => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 'v']));
    expect(ExecuteRequestSchema.safeParse({ ...exec, queryParams: many(50) }).success).toBe(true);
    expect(ExecuteRequestSchema.safeParse({ ...exec, queryParams: many(51) }).success).toBe(false);
    expect(ExecuteRequestSchema.safeParse({ ...exec, headers: many(31) }).success).toBe(false);
    expect(ExecuteRequestSchema.safeParse({ ...exec, queryParams: { a: 'x'.repeat(2049) } }).success).toBe(false);
    expect(ExecuteRequestSchema.safeParse({ ...exec, queryParams: { '': 'x' } }).success).toBe(false);
  });
  it('round-trips a request and results through JSON', () => {
    const resolved = ResolvedRequestSchema.parse({
      method: 'GET',
      pathTemplate: '/x',
      url: 'http://127.0.0.1:4010/x',
      environmentId: 'charge-fallback',
      pathParams: {},
      queryParams: {},
      headers: {},
    });
    const response = {
      outcome: 'response',
      request: resolved,
      statusCode: 200,
      statusText: 'OK',
      durationMs: 3,
      contentType: 'application/json',
      safeHeaders: {},
      body: { kind: 'json', value: { a: 1 } },
    };
    const err = { outcome: 'transport-error', request: resolved, durationMs: 1, error: { code: 'TIMEOUT', message: 'm' } };
    for (const r of [response, err]) {
      expect(ExecutionResultSchema.parse(JSON.parse(JSON.stringify(r)))).toEqual(r);
    }
    expect(ExecutionResultSchema.safeParse({ outcome: 'other' }).success).toBe(false);
    const e = ExecuteRequestSchema.parse(exec);
    expect(ExecuteRequestSchema.parse(JSON.parse(JSON.stringify(e)))).toEqual(e);
  });
});

describe('W2 test design contracts', () => {
  const validRequest = { collectionId: 'c', operationId: 'op', categories: ['positive', 'boundary'], environmentId: 'charge-fallback' };
  const testCase = {
    id: 'tc_0123456789abcdef',
    operationId: 'op',
    category: 'positive',
    request,
    assertions: [{ type: 'status', expected: 200 }],
    requiresReview: false,
    rationale: 'r',
  };
  const response = {
    collectionId: 'c',
    operationId: 'op',
    environmentId: 'charge-fallback',
    dataClass: 'synthetic',
    cases: [testCase],
    warnings: [{ code: 'requires-review', message: 'm', path: 'query.page', caseId: 'tc_0123456789abcdef' }],
    pairwise: {
      source: 'synthetic-fixture',
      label: 'FALLBACK',
      factors: [{ name: 'A', values: ['0', '1'] }],
      rows: [['0']],
      required: 0,
      covered: 0,
      missing: [],
    },
    truncated: false,
  };

  it('accepts a valid request and rejects malformed ones', () => {
    expect(GenerateTestsRequestSchema.safeParse(validRequest).success).toBe(true);
    for (const bad of [
      { ...validRequest, categories: [] },
      { ...validRequest, categories: ['fuzz'] },
      { ...validRequest, extra: 1 },
      { ...validRequest, operationId: 'x'.repeat(257) },
      { ...validRequest, collectionId: '' },
    ]) {
      expect(GenerateTestsRequestSchema.safeParse(bad).success).toBe(false);
    }
  });
  it('round-trips a response through JSON and caps the case list', () => {
    expect(GenerateTestsResponseSchema.parse(JSON.parse(JSON.stringify(response)))).toEqual(response);
    const many = Array.from({ length: MAX_CASES_PER_OPERATION + 1 }, () => testCase);
    expect(GenerateTestsResponseSchema.safeParse({ ...response, cases: many }).success).toBe(false);
  });
  it('parses a schema assertion with or without a dialect', () => {
    expect(AssertionSchema.safeParse({ type: 'schema', schema: {} }).success).toBe(true);
    expect(AssertionSchema.safeParse({ type: 'schema', schema: {}, dialect: 'openapi-3.0' }).success).toBe(true);
    expect(AssertionSchema.safeParse({ type: 'schema', schema: {}, dialect: 'draft-07' }).success).toBe(false);
  });
  it('old operations without the new fields parse with defaults', () => {
    const r = ApiOperationSchema.parse({ id: 'op', method: 'GET', path: '/x', parameters: [], responses: {} });
    expect(r.securitySource).toBe('none');
    expect(r.authOptional).toBe(false);
  });
});
