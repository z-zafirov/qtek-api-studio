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
