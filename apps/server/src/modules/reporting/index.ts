import type {
  ApiCollection,
  OperationReportRow,
  ReportGroupRow,
  RunBlockReason,
  RunCaseSnapshot,
  RunReport,
  TargetConfig,
  TestRunResult,
} from '@studio/contracts';
import { toEnvironmentSummary } from '../security/targets.js';

/** Reporting: builds run summaries and reports. */
export interface ReportInput {
  results: readonly TestRunResult[];
  /** Measured wall-clock of the whole run, never the sum of case durations. */
  durationMs: number;
  timedOut: boolean;
  collection: Pick<ApiCollection, 'id' | 'title' | 'operations' | 'provenance'>;
  environment: TargetConfig;
  /** Immutable copies of the stored cases that ran; absent for a legacy inline run. */
  snapshots?: readonly RunCaseSnapshot[];
  /** Cases the caller asked for, which can exceed `results.length`. */
  requested?: number;
  /** Design coverage of stored cases, computed by the runner at run start. Never execution coverage. */
  design?: {
    operationsWithCases: string[];
    operationsWithGeneratedCases: string[];
    storedCases: { generated: number; manual: number; modified: number };
  };
}

const UNTAGGED = '(untagged)';

function groupRow(key: string, rows: readonly TestRunResult[]): ReportGroupRow {
  const n = (verdict: TestRunResult['verdict']): number => rows.filter((r) => r.verdict === verdict).length;
  const passed = n('passed');
  const failed = n('failed');
  const errors = n('error');
  const denominator = passed + failed + errors;
  return {
    key,
    total: rows.length,
    passed,
    failed,
    errors,
    skipped: n('skipped'),
    blocked: rows.filter((r) => r.skipReason === 'blocked').length,
    passRate: denominator === 0 ? null : passed / denominator,
  };
}

function groupBy(results: readonly TestRunResult[], keysOf: (r: TestRunResult) => string[]): ReportGroupRow[] {
  const groups = new Map<string, TestRunResult[]>();
  for (const r of results) for (const key of new Set(keysOf(r))) groups.set(key, [...(groups.get(key) ?? []), r]);
  return [...groups.keys()].sort().map((key) => groupRow(key, groups.get(key) ?? []));
}

function dataSource(environment: TargetConfig): RunReport['dataSource'] {
  // Same rule as the environment list: the execution environment decides, not the spec provenance.
  const kind = toEnvironmentSummary(environment).mode === 'offline' ? 'fallback' : 'live';
  const label =
    kind === 'fallback'
      ? `FALLBACK — synthetic local fixture, not Charge (${environment.label})`
      : `LIVE — ${environment.label} (${environment.verification}; not the E2 contract)`;
  return { kind, label, environmentId: environment.id, environmentLabel: environment.label };
}

/** Pure. Skipped results never enter the pass-rate denominator; coverage counts only operations that got an HTTP response. */
export function buildReport(input: ReportInput): RunReport {
  const { results, collection } = input;
  const count = (verdict: TestRunResult['verdict']): number => results.filter((r) => r.verdict === verdict).length;
  const passed = count('passed');
  const failed = count('failed');
  const errors = count('error');
  const denominator = passed + failed + errors;

  const executedOperationIds = [...new Set(results.filter((r) => r.evidence?.statusCode !== undefined).map((r) => r.operationId))].sort();
  const imported = collection.operations.length;
  const blocked = results.filter((r) => r.skipReason === 'blocked').length;
  const opById = new Map(collection.operations.map((op) => [op.id, op]));
  const tagsOf = (operationId: string): string[] => {
    const tags = opById.get(operationId)?.tags ?? [];
    return tags.length === 0 ? [UNTAGGED] : [...tags];
  };
  const executedSet = new Set(executedOperationIds);
  const byOperation: OperationReportRow[] = groupBy(results, (r) => [r.operationId]).map((row) => {
    const op = opById.get(row.key);
    const sample = results.find((r) => r.operationId === row.key);
    return {
      ...row,
      operationId: row.key,
      method: op?.method ?? sample?.method ?? 'GET',
      path: op?.path ?? sample?.path ?? '',
      tags: [...(op?.tags ?? [])],
      executed: executedSet.has(row.key),
    };
  });
  const reasonCounts = new Map<RunBlockReason, number>();
  for (const r of results) for (const b of r.blockReasons ?? []) reasonCounts.set(b.reason, (reasonCounts.get(b.reason) ?? 0) + 1);
  const design = input.design;

  return {
    counts: { passed, failed, errors, skipped: count('skipped'), total: results.length,
      ...(blocked > 0 || input.snapshots !== undefined ? { blocked } : {}),
    },
    passRate: { numerator: passed, denominator, value: denominator === 0 ? null : passed / denominator },
    failedTests: failed,
    failedAssertions: results
      .filter((r) => r.verdict === 'failed')
      .reduce((sum, r) => sum + r.assertionResults.filter((a) => !a.passed).length, 0),
    intentionalFailures: results.filter((r) => r.intentionalFailure).length,
    durationMs: input.durationMs,
    timedOut: input.timedOut,
    operationCoverage: {
      executed: executedOperationIds.length,
      imported,
      value: imported === 0 ? null : executedOperationIds.length / imported,
      executedOperationIds,
      scope: 'collection-imported-operations',
      scopeLabel: `Unique operations with an HTTP response / all ${imported} operations imported in collection "${collection.title}"`,
    },
    dataSource: dataSource(input.environment),
    specSource: collection.provenance.dataClass,
    selection: {
      requestedCases: input.requested ?? results.length,
      selectedOperations: new Set(results.map((r) => r.operationId)).size,
    },
    byOrigin: groupBy(results, (r) => [r.origin ?? 'legacy']),
    byMethod: groupBy(results, (r) => [r.method]),
    byTag: groupBy(results, (r) => tagsOf(r.operationId)),
    byCategory: groupBy(results, (r) => [r.category]),
    byOperation,
    blockReasons: [...reasonCounts.keys()].sort().map((reason) => ({ reason, count: reasonCounts.get(reason) ?? 0 })),
    ...(design
      ? {
          design: {
            operationsWithCases: design.operationsWithCases.length,
            operationsWithGeneratedCases: design.operationsWithGeneratedCases.length,
            storedCases: design.storedCases,
            imported,
            scope: 'design-only-not-execution' as const,
            scopeLabel: 'Operations with stored test cases (design only; not execution coverage)',
          },
        }
      : {}),
  };
}
