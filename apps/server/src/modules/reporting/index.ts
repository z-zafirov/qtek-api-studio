import type { ApiCollection, RunReport, TargetConfig, TestRunResult } from '@studio/contracts';
import { toEnvironmentSummary } from '../security/targets.js';

/** Reporting: builds run summaries and reports. */
export interface ReportInput {
  results: readonly TestRunResult[];
  /** Measured wall-clock of the whole run, never the sum of case durations. */
  durationMs: number;
  timedOut: boolean;
  collection: Pick<ApiCollection, 'id' | 'title' | 'operations' | 'provenance'>;
  environment: TargetConfig;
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

  return {
    counts: { passed, failed, errors, skipped: count('skipped'), total: results.length },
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
  };
}
