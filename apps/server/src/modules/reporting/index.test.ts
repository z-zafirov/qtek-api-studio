import type { TargetConfig, TestRunResult } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { buildReport, type ReportInput } from './index.js';

const fallbackEnv: TargetConfig = {
  id: 'charge-fallback',
  label: 'Fallback (local)',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET'],
};
const liveEnv: TargetConfig = {
  id: 'charge-demo',
  label: 'QACraft Charge Demo',
  status: 'enabled',
  verification: 'verified',
  origin: 'https://charge-api.qacraft.org',
  allowedMethods: ['GET'],
};
const operations = ['a', 'b', 'c'].map((id) => ({ id, method: 'GET' as const, path: `/${id}`, tags: [], deprecated: false, security: [], requiresAuth: false, securitySource: 'none' as const, authOptional: false, parameters: [], responses: {} }));
const collection: ReportInput['collection'] = {
  id: 'col',
  title: 'Charge-like',
  operations,
  provenance: { kind: 'file', dataClass: 'local-file', importedAt: '2026-12-16T00:00:00.000Z' },
};

let n = 0;
function result(over: Partial<TestRunResult> & Pick<TestRunResult, 'verdict'>): TestRunResult {
  n += 1;
  return {
    testCaseId: `tc_${n}`,
    operationId: 'a',
    category: 'positive',
    method: 'GET',
    path: '/a',
    reviewed: false,
    intentionalFailure: false,
    durationMs: 1,
    assertionResults: [],
    ...over,
  };
}
const withResponse = (verdict: TestRunResult['verdict'], operationId = 'a', over: Partial<TestRunResult> = {}): TestRunResult =>
  result({
    verdict,
    operationId,
    statusCode: 200,
    evidence: { method: 'GET', url: 'http://x/', statusCode: 200, contentType: null, safeHeaders: {}, bodyKind: 'json' },
    ...over,
  });
const input = (results: TestRunResult[], over: Partial<ReportInput> = {}): ReportInput => ({
  results,
  durationMs: 12.5,
  timedOut: false,
  collection,
  environment: fallbackEnv,
  ...over,
});
const mixed = (): TestRunResult[] => [
  withResponse('passed'),
  withResponse('passed'),
  withResponse('failed'),
  result({ verdict: 'error', errorCode: 'TIMEOUT' }),
  result({ verdict: 'skipped', skipReason: 'not-reviewed' }),
  result({ verdict: 'skipped', skipReason: 'no-assertions' }),
  result({ verdict: 'skipped', skipReason: 'run-timeout' }),
];

describe('buildReport', () => {
  it('counts passed/failed/errors/skipped and total', () => {
    expect(buildReport(input(mixed())).counts).toEqual({ passed: 2, failed: 1, errors: 1, skipped: 3, total: 7 });
  });
  it('pass rate excludes skipped: 2 passed, 1 failed, 1 error, 3 skipped → 2/4', () => {
    expect(buildReport(input(mixed())).passRate).toEqual({ numerator: 2, denominator: 4, value: 0.5 });
  });
  it('pass rate is null with a zero denominator (all skipped)', () => {
    const report = buildReport(input([result({ verdict: 'skipped', skipReason: 'not-reviewed' })]));
    expect(report.passRate).toEqual({ numerator: 0, denominator: 0, value: null });
  });
  it('failed tests and failed assertions are counted separately (1 failed test with 2 failed assertions → 1 and 2)', () => {
    const failed = withResponse('failed', 'a', {
      assertionResults: [
        { type: 'status', passed: false, message: 'm' },
        { type: 'schema', passed: false, message: 'm' },
        { type: 'json-exists', passed: true, message: 'm' },
      ],
    });
    const report = buildReport(input([failed, withResponse('passed', 'a', { assertionResults: [{ type: 'status', passed: true }] })]));
    expect(report.failedTests).toBe(1);
    expect(report.failedAssertions).toBe(2);
  });
  it('failed assertions of error results are not counted', () => {
    const errored = result({ verdict: 'error', errorCode: 'TIMEOUT', assertionResults: [{ type: 'status', passed: false, message: 'No response' }] });
    const report = buildReport(input([errored]));
    expect(report.failedTests).toBe(0);
    expect(report.failedAssertions).toBe(0);
  });
  it('coverage counts unique operation ids with an HTTP response over imported operations, with scope label', () => {
    const report = buildReport(input([withResponse('passed', 'b'), withResponse('failed', 'b'), withResponse('passed', 'a')]));
    expect(report.operationCoverage).toMatchObject({
      executed: 2,
      imported: 3,
      executedOperationIds: ['a', 'b'],
      scope: 'collection-imported-operations',
      scopeLabel: 'Unique operations with an HTTP response / all 3 operations imported in collection "Charge-like"',
    });
    expect(report.operationCoverage.value).toBeCloseTo(2 / 3);
  });
  it('coverage ignores refused, transport-error and skipped results', () => {
    const transport = result({
      verdict: 'error',
      operationId: 'b',
      errorCode: 'CONNECTION_FAILED',
      evidence: { method: 'GET', url: 'http://x/', contentType: null, safeHeaders: {}, bodyKind: 'none' },
    });
    const refused = result({ verdict: 'error', operationId: 'c', errorCode: 'VALIDATION_FAILED' });
    const skipped = result({ verdict: 'skipped', operationId: 'c', skipReason: 'not-reviewed' });
    const report = buildReport(input([transport, refused, skipped]));
    expect(report.operationCoverage).toMatchObject({ executed: 0, imported: 3, value: 0, executedOperationIds: [] });
  });
  it('coverage is null when the collection has no operations', () => {
    expect(buildReport(input([], { collection: { ...collection, operations: [] } })).operationCoverage.value).toBeNull();
  });
  it('data source is fallback for synthetic-fallback and live for verified, labels never claim E2', () => {
    const fallback = buildReport(input([])).dataSource;
    expect(fallback).toEqual({
      kind: 'fallback',
      label: 'FALLBACK — synthetic local fixture, not Charge (Fallback (local))',
      environmentId: 'charge-fallback',
      environmentLabel: 'Fallback (local)',
    });
    const live = buildReport(input([], { environment: liveEnv })).dataSource;
    expect(live.kind).toBe('live');
    expect(live.label).toBe('LIVE — QACraft Charge Demo (verified; not the E2 contract)');
  });
  it('data source follows the environment, not the spec provenance', () => {
    const live = { ...collection, provenance: { ...collection.provenance, dataClass: 'live' as const } };
    const report = buildReport(input([], { collection: live }));
    expect(report.dataSource.kind).toBe('fallback');
    expect(report.specSource).toBe('live');
  });
  it('durationMs is passed through (measured, not summed) and timedOut too', () => {
    const report = buildReport(input([withResponse('passed', 'a', { durationMs: 99 })], { durationMs: 7, timedOut: true }));
    expect(report.durationMs).toBe(7);
    expect(report.timedOut).toBe(true);
  });
  it('intentionalFailures counts demo rows and they stay in failed', () => {
    const report = buildReport(input([withResponse('passed'), withResponse('failed', 'a', { intentionalFailure: true })]));
    expect(report.intentionalFailures).toBe(1);
    expect(report.counts.failed).toBe(1);
  });
});

describe('buildReport stored-run breakdowns', () => {
  const blockedResult = (operationId: string, reason: 'no-assertions' | 'not-approved' = 'not-approved', over: Partial<TestRunResult> = {}): TestRunResult =>
    result({ verdict: 'skipped', skipReason: 'blocked', operationId, blockReasons: [{ reason, message: 'm' }], ...over });
  const tagged = {
    ...collection,
    operations: operations.map((op, i) => ({ ...op, tags: [['pay', 'core'], [], ['pay']][i] ?? [] })),
  };

  it('blocked is a subset of skipped and excluded from pass rate', () => {
    const report = buildReport(input([withResponse('passed'), blockedResult('b'), result({ verdict: 'skipped', skipReason: 'not-reviewed' })]));
    expect(report.counts).toEqual({ passed: 1, failed: 0, errors: 0, skipped: 2, total: 3, blocked: 1 });
    expect(report.passRate).toEqual({ numerator: 1, denominator: 1, value: 1 });
  });
  it('coverage ignores blocked and generated-only operations', () => {
    const report = buildReport(
      input([withResponse('passed', 'a'), blockedResult('b')], {
        design: { operationsWithCases: ['a', 'b', 'c'], operationsWithGeneratedCases: ['c'], storedCases: { generated: 3, manual: 0, modified: 0 } },
      }),
    );
    expect(report.operationCoverage.executedOperationIds).toEqual(['a']);
    expect(report.operationCoverage.executed).toBe(1);
  });
  it('groups by origin, method, tag, category, operation with consistent totals', () => {
    const rows = [
      withResponse('passed', 'a', { origin: 'generated' }),
      withResponse('failed', 'a', { origin: 'manual', category: 'negative' }),
      blockedResult('b', 'not-approved', { origin: 'generated' }),
      withResponse('passed', 'c'),
    ];
    const report = buildReport(input(rows, { collection: tagged }));
    const sum = (g: { total: number }[] | undefined): number => (g ?? []).reduce((t, r) => t + r.total, 0);
    expect(report.byOrigin?.map((r) => r.key)).toEqual(['generated', 'legacy', 'manual']);
    expect(sum(report.byOrigin)).toBe(4);
    expect(sum(report.byMethod)).toBe(4);
    expect(sum(report.byCategory)).toBe(4);
    expect(sum(report.byOperation)).toBe(4);
    const tags = Object.fromEntries((report.byTag ?? []).map((r) => [r.key, r.total]));
    expect(tags).toEqual({ pay: 3, core: 2, '(untagged)': 1 });
    const opA = report.byOperation?.find((r) => r.operationId === 'a');
    expect(opA).toMatchObject({ total: 2, passed: 1, failed: 1, passRate: 0.5, executed: true, tags: ['pay', 'core'], path: '/a' });
    const opB = report.byOperation?.find((r) => r.operationId === 'b');
    expect(opB).toMatchObject({ blocked: 1, skipped: 1, passRate: null, executed: false });
  });
  it('blockReasons counted', () => {
    const report = buildReport(input([blockedResult('a'), blockedResult('b'), blockedResult('c', 'no-assertions')]));
    expect(report.blockReasons).toEqual([
      { reason: 'no-assertions', count: 1 },
      { reason: 'not-approved', count: 2 },
    ]);
  });
  it('selection uses requested when given, else the result count', () => {
    const rows = [withResponse('passed', 'a'), withResponse('passed', 'a')];
    expect(buildReport(input(rows)).selection).toEqual({ requestedCases: 2, selectedOperations: 1 });
    expect(buildReport(input(rows, { requested: 5 })).selection).toEqual({ requestedCases: 5, selectedOperations: 1 });
  });
  it('design figure never changes operationCoverage', () => {
    const rows = [withResponse('passed', 'a')];
    const plain = buildReport(input(rows));
    const withDesign = buildReport(
      input(rows, { design: { operationsWithCases: ['a', 'b'], operationsWithGeneratedCases: ['b'], storedCases: { generated: 2, manual: 1, modified: 0 } } }),
    );
    expect(withDesign.operationCoverage).toEqual(plain.operationCoverage);
    expect(withDesign.design).toEqual({
      operationsWithCases: 2,
      operationsWithGeneratedCases: 1,
      storedCases: { generated: 2, manual: 1, modified: 0 },
      imported: 3,
      scope: 'design-only-not-execution',
      scopeLabel: 'Operations with stored test cases (design only; not execution coverage)',
    });
    expect(plain.design).toBeUndefined();
  });
  it('legacy input without snapshots yields the old fields identical', () => {
    const report = buildReport(input(mixed()));
    expect(report.counts).toEqual({ passed: 2, failed: 1, errors: 1, skipped: 3, total: 7 });
    expect(report.passRate).toEqual({ numerator: 2, denominator: 4, value: 0.5 });
    expect(report.operationCoverage.executedOperationIds).toEqual(['a']);
    expect(report.byOrigin).toEqual([expect.objectContaining({ key: 'legacy', total: 7 })]);
  });
});
