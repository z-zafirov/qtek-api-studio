import { describe, expect, it } from 'vitest';
import {
  ApiOperationSchema,
  ApiRequestSchema,
  AssertionSchema,
  CredentialRefSummarySchema,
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
