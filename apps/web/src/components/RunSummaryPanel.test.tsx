import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ResultFilter, RunState } from '../state/studio-state.js';
import { runDetail, timedOutRunDetail } from './fixtures.js';
import { RunSummaryPanel } from './RunSummaryPanel.js';

const render = (run: RunState, filter: ResultFilter = 'all'): string =>
  renderToStaticMarkup(<RunSummaryPanel run={run} resultFilter={filter} onResultFilterChange={() => undefined} />);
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
});
