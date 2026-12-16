import { describe, expect, it } from 'vitest';
import {
  INTENTIONAL_FAILURE_STATUS,
  MAX_CASES_PER_RUN,
  MAX_PREFLIGHT_CASES,
  PreflightRequestSchema,
  RunBlockReasonSchema,
  RunIdSchema,
  RunTestsAnyRequestSchema,
  RunStoredTestsRequestSchema,
  SkipReasonSchema,
  RunTestsRequestSchema,
  TestRunDetailSchema,
} from './test-runs.js';
import { BlockReasonSchema } from './errors.js';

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

const ref = (i: number) => ({ id: `tcr_${i.toString(16).padStart(16, '0')}`, revision: 1 });
const stored = (n: number, extra: Record<string, unknown> = {}) => ({
  collectionId: 'col',
  environmentId: 'env',
  refs: Array.from({ length: n }, (_v, i) => ref(i)),
  ...extra,
});

describe('stored run request', () => {
  it('rejects 21 refs with the exact count in the message', () => {
    const r = RunStoredTestsRequestSchema.safeParse(stored(21));
    expect(r.success).toBe(false);
    const message = r.error?.issues.map((i) => i.message).join(' ') ?? '';
    expect(message).toContain('21');
    expect(message).toContain('20');
    expect(RunStoredTestsRequestSchema.safeParse(stored(20)).success).toBe(true);
  });
  it('reports the real count above the preflight cap too', () => {
    const r = RunStoredTestsRequestSchema.safeParse(stored(1500));
    expect(r.error?.issues.map((i) => i.message).join(' ')).toContain('1500');
  });
  it('refuses duplicate ref ids at refs.1.id', () => {
    const r = RunStoredTestsRequestSchema.safeParse({ ...stored(0), refs: [ref(1), ref(1)] });
    expect(r.error?.issues.some((i) => i.path.join('.') === 'refs.1.id')).toBe(true);
  });
  it('union routes inline and stored bodies; both keys refused', () => {
    expect(RunTestsAnyRequestSchema.safeParse(request(1)).success).toBe(true);
    expect(RunTestsAnyRequestSchema.safeParse(stored(1)).success).toBe(true);
    expect(RunTestsAnyRequestSchema.safeParse({ ...request(1), refs: [ref(1)] }).success).toBe(false);
  });
  it('the legacy inline count message names the count', () => {
    const r = RunTestsRequestSchema.safeParse(request(20, { includeIntentionalFailure: true }));
    expect(r.error?.issues[0]?.message).toBe('21 cases selected; a run takes at most 20');
  });
});

describe('old run fixtures and enums', () => {
  it('an old TestRunDetail without the new fields still parses', () => {
    expect(TestRunDetailSchema.safeParse(detail()).success).toBe(true);
  });
  it('blocked is a SkipReason; RunBlockReason accepts every BlockReason', () => {
    expect(SkipReasonSchema.safeParse('blocked').success).toBe(true);
    expect(SkipReasonSchema.safeParse('run-timeout').success).toBe(true);
    for (const reason of BlockReasonSchema.options) expect(RunBlockReasonSchema.safeParse(reason).success).toBe(true);
    expect(RunBlockReasonSchema.safeParse('revision-changed').success).toBe(true);
    expect(RunBlockReasonSchema.safeParse('nope').success).toBe(false);
  });
});

describe('PreflightRequestSchema', () => {
  const base = { collectionId: 'col', environmentId: 'env' };
  it('caps refs at MAX_PREFLIGHT_CASES', () => {
    const refs = (n: number) => Array.from({ length: n }, (_v, i) => ref(i));
    expect(PreflightRequestSchema.safeParse({ ...base, selection: { kind: 'refs', refs: refs(MAX_PREFLIGHT_CASES) } }).success).toBe(true);
    expect(PreflightRequestSchema.safeParse({ ...base, selection: { kind: 'refs', refs: refs(MAX_PREFLIGHT_CASES + 1) } }).success).toBe(false);
  });
  it('accepts the all selection with optional operation ids', () => {
    expect(PreflightRequestSchema.safeParse({ ...base, selection: { kind: 'all' } }).success).toBe(true);
    expect(PreflightRequestSchema.safeParse({ ...base, selection: { kind: 'all', operationIds: [] } }).success).toBe(false);
  });
});
