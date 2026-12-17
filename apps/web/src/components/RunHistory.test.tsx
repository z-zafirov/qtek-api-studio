import type { RunListResponse } from '@studio/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RunHistory } from './RunHistory.js';

const run = (id: string, startedAt: string, passed: number) => ({
  id,
  collectionId: 'col_1',
  environmentId: 'charge-fallback',
  status: 'completed' as const,
  startedAt,
  finishedAt: startedAt,
  counts: { passed, failed: 1, errors: 0, skipped: 0, total: passed + 1 },
  passRate: { numerator: passed, denominator: passed + 1, value: passed / (passed + 1) },
  selection: { kind: 'stored' as const, requested: passed + 1 },
});
const response: RunListResponse = {
  runs: [run('run_aaaaaaaaaaaaaaaa', '2026-12-16T10:00:00.000Z', 1), run('run_bbbbbbbbbbbbbbbb', '2026-12-16T11:00:00.000Z', 3)],
  storage: 'in-memory',
};
const render = (runs: Parameters<typeof RunHistory>[0]['runs'], onOpen: (id: string) => void = () => undefined): string => renderToStaticMarkup(<RunHistory runs={runs} onOpen={onOpen} />);

describe('RunHistory', () => {
  it('lists runs newest first with counts', () => {
    const html = render({ kind: 'ok', response });
    expect(html.indexOf('run_bbbbbbbbbbbbbbbb')).toBeLessThan(html.indexOf('run_aaaaaaaaaaaaaaaa'));
    expect(html).toContain('charge-fallback');
    expect(html).toContain('3/4 (75.0%)');
    expect(html).toContain('Requested 4');
  });
  it('Open calls onOpen with id', () => {
    const calls: string[] = [];
    const tree = RunHistory({ runs: { kind: 'ok', response }, onOpen: (id) => calls.push(id) });
    const html = renderToStaticMarkup(tree);
    expect(html.match(/>Open</g)).toHaveLength(2);
    // The first button belongs to the newest run.
    const buttons: { props: { onClick: () => void } }[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (typeof node !== 'object' || node === null) return;
      const el = node as { type?: unknown; props?: { children?: unknown; onClick?: () => void } };
      if (el.type === 'button' && el.props?.onClick !== undefined) buttons.push(el as { props: { onClick: () => void } });
      walk(el.props?.children);
    };
    walk(tree);
    buttons[0]?.props.onClick();
    expect(calls).toEqual(['run_bbbbbbbbbbbbbbbb']);
  });
  it('in-memory label', () => {
    expect(render({ kind: 'ok', response })).toContain('Stored in memory; lost on restart');
    expect(render({ kind: 'ok', response: { runs: [], storage: 'in-memory' } })).toContain('No stored runs yet');
    expect(render({ kind: 'error', error: { code: 'NETWORK', message: 'down' } })).toContain('down');
  });
});
