import { describe, expect, it } from 'vitest';
import {
  INTENTIONAL_FAILURE_STATUS,
  MAX_CASES_PER_RUN,
  RunIdSchema,
  RunTestsRequestSchema,
  TestRunDetailSchema,
} from './test-runs.js';

const testCase = (id: string) => ({
  id,
  operationId: 'op',
  category: 'positive',
  request: { operationId: 'op', environmentId: 'env', pathParams: {}, queryParams: {}, headers: {} },
  assertions: [{ type: 'status', expected: 200 }],
  requiresReview: false,
  rationale: 'r',
});
const request = (n: number, extra: Record<string, unknown> = {}) => ({
  collectionId: 'col',
  environmentId: 'env',
  cases: Array.from({ length: n }, (_v, i) => testCase(`tc_${i}`)),
  ...extra,
});

const counts = { passed: 1, failed: 0, errors: 0, skipped: 0, total: 1 };
const detail = () => ({
  id: 'run_0123456789abcdef',
  results: [],
  passed: 1,
  failed: 0,
  errors: 0,
  skipped: 0,
  collectionId: 'col',
  environmentId: 'env',
  status: 'completed',
  startedAt: '2026-12-16T00:00:00.000Z',
  finishedAt: '2026-12-16T00:00:01.000Z',
  durationMs: 1000,
  limits: { maxCases: MAX_CASES_PER_RUN, runTimeoutMs: 60_000, retries: 0, sequential: true },
  report: {
    counts,
    passRate: { numerator: 1, denominator: 1, value: 1 },
    failedTests: 0,
    failedAssertions: 0,
    intentionalFailures: 0,
    durationMs: 1000,
    timedOut: false,
    operationCoverage: {
      executed: 1,
      imported: 3,
      value: 1 / 3,
      executedOperationIds: ['op'],
      scope: 'collection-imported-operations',
      scopeLabel: 'x',
    },
    dataSource: { kind: 'fallback', label: 'FALLBACK', environmentId: 'env', environmentLabel: 'Env' },
    specSource: 'local-file',
  },
});

describe('RunTestsRequestSchema', () => {
  it('defaults reviewed and includeIntentionalFailure to false', () => {
    const parsed = RunTestsRequestSchema.parse(request(1));
    expect(parsed.includeIntentionalFailure).toBe(false);
    expect(parsed.cases[0]?.reviewed).toBe(false);
  });
  it('rejects more than MAX_CASES_PER_RUN cases', () => {
    expect(RunTestsRequestSchema.safeParse(request(MAX_CASES_PER_RUN)).success).toBe(true);
    expect(RunTestsRequestSchema.safeParse(request(MAX_CASES_PER_RUN + 1)).success).toBe(false);
    expect(RunTestsRequestSchema.safeParse(request(0)).success).toBe(false);
  });
  it('rejects MAX_CASES_PER_RUN cases plus the demo', () => {
    expect(RunTestsRequestSchema.safeParse(request(MAX_CASES_PER_RUN, { includeIntentionalFailure: true })).success).toBe(false);
    expect(RunTestsRequestSchema.safeParse(request(MAX_CASES_PER_RUN - 1, { includeIntentionalFailure: true })).success).toBe(true);
  });
  it('rejects duplicate case ids', () => {
    const dup = { ...request(1), cases: [testCase('tc_a'), testCase('tc_a')] };
    const out = RunTestsRequestSchema.safeParse(dup);
    expect(out.success).toBe(false);
    expect(JSON.stringify(out.error?.issues)).toContain('Duplicate case id');
  });
  it('rejects unknown keys on request and case', () => {
    expect(RunTestsRequestSchema.safeParse({ ...request(1), extra: 1 }).success).toBe(false);
    expect(RunTestsRequestSchema.safeParse({ ...request(1), cases: [{ ...testCase('a'), extra: 1 }] }).success).toBe(false);
  });
});

describe('TestRunDetailSchema', () => {
  it('accepts a complete detail and exposes the demo status constant', () => {
    expect(TestRunDetailSchema.safeParse(detail()).success).toBe(true);
    expect(INTENTIONAL_FAILURE_STATUS).toBe(418);
  });
  it('requires report and limits, and rejects extra keys', () => {
    const without = (key: string) => Object.fromEntries(Object.entries(detail()).filter(([k]) => k !== key));
    expect(TestRunDetailSchema.safeParse(without('report')).success).toBe(false);
    expect(TestRunDetailSchema.safeParse(without('limits')).success).toBe(false);
    expect(TestRunDetailSchema.safeParse({ ...detail(), extra: 1 }).success).toBe(false);
  });
});

describe('RunIdSchema', () => {
  it('accepts run_ plus 16 hex digits only', () => {
    expect(RunIdSchema.safeParse('run_0123456789abcdef').success).toBe(true);
    expect(RunIdSchema.safeParse('run_0123').success).toBe(false);
    expect(RunIdSchema.safeParse('../etc').success).toBe(false);
  });
});
