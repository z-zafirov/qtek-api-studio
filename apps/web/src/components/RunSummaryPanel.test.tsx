import type { TestRunDetail, TestRunResult } from '@studio/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReportGroupBy, ResultFilter, RunState } from '../state/studio-state.js';
import { runDetail, timedOutRunDetail } from './fixtures.js';
import { RunSummaryPanel } from './RunSummaryPanel.js';

const render = (run: RunState, filter: ResultFilter = 'all', groupBy: ReportGroupBy = 'none'): string =>
  renderToStaticMarkup(
    <RunSummaryPanel run={run} resultFilter={filter} onResultFilterChange={() => undefined} groupBy={groupBy} onGroupByChange={() => undefined} />,
  );
const result = (detail = runDetail): RunState => ({ kind: 'result', run: detail });

describe('RunSummaryPanel', () => {
  it('idle/loading/error states', () => {
    expect(render({ kind: 'idle' })).toContain('No run yet');
    expect(render({ kind: 'idle' })).toContain('<h2>Run Summary</h2>');
    expect(render({ kind: 'loading' })).toContain('Running…');
    const html = render({ kind: 'error', error: { code: 'RUN_IN_PROGRESS', message: 'A test run is already in progress' } });
    expect(html).toContain('role="alert"');
    expect(html).toContain('RUN_IN_PROGRESS');
    expect(html).toContain('A test run is already in progress');
  });
  it('shows counts, pass rate with skipped excluded, failed tests and failed assertions separately, measured duration, coverage numerator/denominator and scope label', () => {
    const html = render(result());
    expect(html).toMatch(/Passed<\/th><td>1</);
    expect(html).toMatch(/Failed<\/th><td>2</);
    expect(html).toMatch(/Errors<\/th><td>1</);
    expect(html).toMatch(/Skipped<\/th><td>1</);
    expect(html).toContain('Pass rate (skipped excluded)');
    expect(html).toContain('1/4 (25.0%)');
    expect(html).toMatch(/Failed tests<\/th><td>2</);
    expect(html).toMatch(/Failed assertions<\/th><td>2</);
    expect(html).toContain('Duration (measured)');
    expect(html).toContain('41.5 ms');
    expect(html).toContain('Operation coverage');
    expect(html).toContain('1/2 (50.0%)');
    expect(html).toContain('Unique operations with an HTTP response / all 2 operations imported');
    expect(html).toMatch(/Intentional failures \(demo\)<\/th><td>1</);
  });
  it('shows n/a when no verdict was executed and omits the demo line without one', () => {
    const none = {
      ...runDetail,
      report: { ...runDetail.report, passRate: { numerator: 0, denominator: 0, value: null }, intentionalFailures: 0, operationCoverage: { ...runDetail.report.operationCoverage, executed: 0, value: 0 } },
    };
    const html = render(result(none));
    expect(html).toContain('n/a (0 executed verdicts)');
    expect(html).not.toContain('Intentional failures (demo)');
  });
  it('labels FALLBACK vs LIVE', () => {
    expect(render(result())).toContain('<span class="badge offline">FALLBACK — synthetic local fixture, not Charge');
    const live = { ...runDetail, report: { ...runDetail.report, dataSource: { kind: 'live' as const, label: 'LIVE — QACraft Charge Demo (verified; not the E2 contract)', environmentId: 'charge-demo', environmentLabel: 'QACraft Charge Demo' } } };
    const html = render(result(live));
    expect(html).toContain('<span class="badge live">LIVE — QACraft Charge Demo (verified; not the E2 contract)');
    expect(html).not.toContain('badge offline">FALLBACK');
  });
  it('demo row is labelled as an intentional demonstration failure', () => {
    const html = render(result());
    expect(html.match(/Intentional demonstration failure — not a confirmed QACraft Charge defect/g)).toHaveLength(1);
    expect(html).toContain('<span class="badge demo">');
    expect(html).toContain('tc_demo');
  });
  it('per-row verdict, status, duration and assertion messages', () => {
    const html = render(result());
    for (const verdict of ['passed', 'failed', 'error', 'skipped']) expect(html).toContain(`<span class="verdict ${verdict}">${verdict}</span>`);
    expect(html).toContain('GET /fallback/v1/stations/{stationId}');
    expect(html).toContain('✓ Status is 200');
    expect(html).toContain('✗ Expected status 200, got 500');
    expect(html).toContain('3.2 ms');
    expect(html).toContain('VALIDATION_FAILED');
    expect(html).toContain('Invalid path parameter value');
    expect(html).toContain('not-reviewed');
    expect(html).toContain('—');
  });
  it('timed-out banner', () => {
    expect(render(result())).not.toContain('timed out');
    const html = render(result(timedOutRunDetail));
    expect(html).toContain('role="alert"');
    expect(html).toContain('Run timed out');
  });
  it('shows KPI cards, a legend from the counts and coverage separate from the pass rate', () => {
    const html = render(result());
    expect(html).toContain('<p class="kpi-value">25.0%</p>');
    for (const legend of ['Passed 1', 'Failed 2', 'Errors 1', 'Skipped 1']) expect(html).toContain(`</span>${legend}</li>`);
    expect(html).toContain('Operation coverage</h2>');
    expect(html).toContain('Pass rate</p>');
  });
  it('filters rows by verdict and opens failed and errored assertions', () => {
    const failed = render(result(), 'failed');
    expect(failed).toContain('tc_fail');
    expect(failed).toContain('tc_demo');
    expect(failed).not.toContain('tc_pass');
    expect(failed.match(/<details open="">/g)).toHaveLength(2);
    expect(render(result(), 'passed')).not.toContain('<details open="">');
    expect(render(result(), 'skipped')).not.toContain('tc_fail');
  });
  it('keeps the server verdict for an expected 4xx', () => {
    const expected = { ...runDetail, results: runDetail.results.slice(0, 1).map((r) => ({ ...r, statusCode: 422 })) };
    const html = render(result(expected));
    expect(html).toContain('<span class="verdict passed">passed</span></td><td>HTTP 422</td>');
  });

  describe('additive report fields', () => {
    const row = (key: string, over: Record<string, unknown> = {}) => ({ key, total: 2, passed: 1, failed: 1, errors: 0, skipped: 0, blocked: 0, passRate: 0.5, ...over });
    const blockedResult = {
      ...(runDetail.results[3] as TestRunResult),
      testCaseId: 'tc_blocked',
      skipReason: 'blocked' as const,
      name: 'Delete station',
      origin: 'manual' as const,
      caseRef: { id: 'tcr_aaaaaaaaaaaaaaaa', revision: 4 },
      blockReasons: [{ reason: 'confirmation-required' as const, message: 'State change was not confirmed' }],
    };
    const rich: TestRunDetail = {
      ...runDetail,
      results: [...runDetail.results, blockedResult],
      selection: { kind: 'stored', requested: 6 },
      report: {
        ...runDetail.report,
        counts: { ...runDetail.report.counts, skipped: 2, total: 6, blocked: 1 },
        selection: { requestedCases: 6, selectedOperations: 2 },
        blockReasons: [{ reason: 'confirmation-required', count: 1 }],
        byOrigin: [row('manual'), row('generated', { passRate: null })],
        byMethod: [row('GET')],
        byTag: [row('stations')],
        byCategory: [row('positive')],
        byOperation: [{ ...row('getStation'), operationId: 'getStation', method: 'GET', path: '/fallback/v1/stations/{stationId}', tags: ['stations'], executed: true }],
        design: {
          operationsWithCases: 2,
          operationsWithGeneratedCases: 1,
          storedCases: { generated: 4, manual: 1, modified: 2 },
          imported: 2,
          scope: 'design-only-not-execution',
          scopeLabel: 'Stored cases per imported operation',
        },
      },
    };
    it('blocked KPI and filter show blocked results with reasons', () => {
      const html = render(result(rich));
      expect(html).toContain('Skipped / blocked');
      expect(html).toContain('of which blocked 1');
      expect(html).toContain('Blocked');
      const only = render(result(rich), 'blocked');
      expect(only).toContain('tc_blocked');
      expect(only).toContain('State change was not confirmed');
      expect(only).toContain('tone-blocked');
      expect(only).not.toContain('tc_pass');
      expect(render(result(rich), 'skipped')).toContain('tc_blocked');
    });
    it('pass rate unchanged when blocked present', () => {
      const html = render(result(rich));
      expect(html).toContain('<p class="kpi-value">25.0%</p>');
      expect(html).toContain('1/4 (25.0%)');
    });
    it('coverage text and denominator unchanged; design card labelled not execution coverage', () => {
      const html = render(result(rich));
      expect(html).toContain('1 of 2 imported operations');
      expect(html).toContain('Design only — not execution coverage');
      expect(html).toContain('Stored cases per imported operation');
      expect(html).toContain('Generation never counts as execution coverage');
      expect(html).toContain('Requested 6 cases · 2 operations selected');
      expect(html).toMatch(/confirmation-required<\/td><td>1</);
    });
    it('group by origin/method/tag/category/operation rows', () => {
      expect(render(result(rich), 'all', 'origin')).toMatch(/manual<\/td><td>2<\/td>/);
      expect(render(result(rich), 'all', 'origin')).toContain('n/a (0 executed verdicts)');
      expect(render(result(rich), 'all', 'method')).toContain('GET');
      expect(render(result(rich), 'all', 'tag')).toContain('stations');
      expect(render(result(rich), 'all', 'category')).toContain('positive');
      const op = render(result(rich), 'all', 'operation');
      expect(op).toContain('/fallback/v1/stations/{stationId}');
      expect(op).toContain('executed: yes');
      expect(render(result(rich), 'all', 'none')).not.toContain('executed: yes');
    });
    it('rows show origin and revision', () => {
      const html = render(result(rich));
      expect(html).toContain('Delete station');
      expect(html).toContain('rev 4');
      expect(html).toContain('manual');
    });
    it('legacy run without new fields renders as before', () => {
      const html = render(result());
      expect(html).not.toContain('Design only');
      expect(html).not.toContain('of which blocked');
      expect(html).not.toContain('Requested ');
      expect(html).not.toContain('rev ');
      expect(html).toContain('Skipped / blocked');
    });
  });
});
