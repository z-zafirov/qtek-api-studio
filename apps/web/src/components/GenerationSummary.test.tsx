import type { BulkGenerateTestsResponse, OperationGenerationResult } from '@studio/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GenerationSummary } from './GenerationSummary.js';

const noop = (): void => undefined;
const perCategory = { positive: 1, negative: 1, boundary: 0, pairwise: 2 };
const op = (over: Partial<OperationGenerationResult> = {}): OperationGenerationResult => ({
  operationId: 'getStation',
  method: 'GET',
  path: '/stations/{stationId}',
  status: 'generated',
  generated: 4,
  created: 3,
  refreshed: 0,
  unchanged: 1,
  duplicates: 0,
  keptModified: 1,
  skippedDeleted: 0,
  replaced: 0,
  perCategory,
  reviewRequired: 2,
  truncated: false,
  caseIds: [],
  warnings: [],
  ...over,
});
const response = (over: Partial<BulkGenerateTestsResponse> = {}, ops: OperationGenerationResult[] = [op()]): BulkGenerateTestsResponse => ({
  collectionId: 'col_1',
  environmentId: 'charge-fallback',
  dataClass: 'synthetic',
  scope: { kind: 'collection' },
  incomplete: false,
  remainingOperationIds: [],
  summary: {
    selected: 2, processed: 2, withCases: 1, withoutApplicable: 1, failed: 0, deferred: 0, totalCases: 4, created: 3, duplicates: 0,
    keptModified: 1, reviewRequired: 2, currentlyEligible: 2, perCategory, durationMs: 12.5,
  },
  operations: ops,
  ...over,
});
const render = (r: BulkGenerateTestsResponse, pairwiseExecuted: Record<string, number> = {}): string =>
  renderToStaticMarkup(<GenerationSummary response={r} pairwiseExecuted={pairwiseExecuted} onGenerateRemaining={noop} />);

describe('GenerationSummary', () => {
  it('summary counts and per-category', () => {
    const html = render(response());
    for (const text of ['Selected 2', 'Processed 2', 'With cases 1', 'Without applicable cases 1', 'Failed 0', 'Deferred 0', 'Total cases 4', 'Created 3', 'Duplicates 0', 'Kept modified 1', 'Review required 2', 'Currently eligible 2'])
      expect(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).toContain(text);
    expect(html).toContain('Positive 1');
    expect(html).toContain('Pairwise 2');
    expect(html).toContain('12.5 ms');
  });
  it('currentlyEligible null shows n/a', () => {
    const r = response();
    expect(render({ ...r, summary: { ...r.summary, currentlyEligible: null } }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).toContain('Currently eligible n/a');
  });
  it('incomplete banner lists deferred count and offers Generate remaining', () => {
    const html = render(
      response({ incomplete: true, remainingOperationIds: ['a', 'b', 'c'] }, [op({ status: 'deferred', reason: 'operation limit reached', generated: 0, created: 0 })]),
    );
    expect(html).toContain('Incomplete: 3 operations were not processed (operation limit reached). Nothing else was claimed.');
    expect(html).toContain('Generate remaining (3)');
    expect(render(response())).not.toContain('Generate remaining');
  });
  it('failed operation shows its error and the others still listed', () => {
    const html = render(response({}, [op(), op({ operationId: 'bad', path: '/bad', status: 'failed', error: { code: 'INTERNAL_ERROR', message: 'generator exploded' } })]));
    expect(html).toContain('generator exploded');
    expect(html).toContain('INTERNAL_ERROR');
    expect(html).toContain('/stations/{stationId}');
    expect(html).toContain('/bad');
    expect(html).toContain('failed');
  });
  it('shows each status badge and reason', () => {
    const html = render(response({}, [op({ status: 'no-applicable-cases', reason: 'no documented factors' }), op({ operationId: 'z', status: 'deferred', reason: 'over the limit' })]));
    expect(html).toContain('no applicable cases');
    expect(html).toContain('no documented factors');
    expect(html).toContain('deferred');
  });
  it('pairwise per operation with covered/required and missing pairs', () => {
    const pairwise = { source: 'documented' as const, label: 'Documented factors', factors: [{ name: 'state', values: ['a', 'b'] }, { name: 'mode', values: ['x', 'y'] }], rows: [['a', 'x'], ['b', 'y']], required: 4, covered: 2, missing: ['state=a,mode=y', 'state=b,mode=x'] };
    const html = render(response({}, [op({ pairwise })]), { getStation: 3 });
    expect(html).toContain('Pair coverage 2/4');
    expect(html).toContain('Missing pairs: state=a,mode=y, state=b,mode=x');
    expect(html).toContain('Executed: 3');
    expect(html).toContain('Designed combinations: 2');
    expect(html).toContain('Documented factors');
    expect(render(response({}, [op({ pairwise: { ...pairwise, source: 'synthetic-fixture' } })]))).toContain('SYNTHETIC FIXTURE');
    expect(render(response({}, [op({ pairwise })]))).toContain('Executed: not run yet');
    expect(html).not.toMatch(/overall pairwise|Pairwise coverage \d+%/i);
  });
  it('warnings capped at 20 with +n more', () => {
    const warnings = Array.from({ length: 25 }, (_, i) => ({ code: 'requires-review', message: `warn ${i}` }) as OperationGenerationResult['warnings'][number]);
    const html = render(response({}, [op({ warnings })]));
    expect(html).toContain('warn 19');
    expect(html).not.toContain('warn 20');
    expect(html).toContain('+5 more');
  });
  it('data class label', () => {
    expect(render(response())).toContain('FALLBACK (synthetic)');
    expect(render(response({ dataClass: 'live' }))).toContain('Live spec (Charge demo, not E2-verified)');
    expect(render(response({ dataClass: 'local-file' }))).toContain('Local file');
  });
});
