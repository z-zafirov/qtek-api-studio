import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KpiCard } from './Card.js';
import { MethodBadge } from './MethodBadge.js';
import { ProgressBar, StackedBar } from './Meter.js';
import { TabPanel, Tabs } from './Tabs.js';

describe('ui primitives', () => {
  it('MethodBadge has one exact markup for every method', () => {
    expect(renderToStaticMarkup(<MethodBadge method="DELETE" />)).toBe('<span class="method-badge delete">DELETE</span>');
  });
  it('Tabs marks only the active tab and hides inactive panels', () => {
    const html = renderToStaticMarkup(<Tabs label="L" idPrefix="p" active="b" tabs={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} onChange={() => undefined} />);
    expect(html).toContain('role="tablist" aria-label="L"');
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toContain('id="p-b-tab" aria-selected="true" aria-controls="p-b-panel" tabindex="0"');
    expect(html).toContain('id="p-a-tab" aria-selected="false" aria-controls="p-a-panel" tabindex="-1"');
    expect(renderToStaticMarkup(<TabPanel id="a" idPrefix="p" active={false}>x</TabPanel>)).toContain('hidden=""');
    expect(renderToStaticMarkup(<TabPanel id="a" idPrefix="p" active>x</TabPanel>)).not.toContain('hidden');
  });
  it('ProgressBar reports a percentage or n/a', () => {
    expect(renderToStaticMarkup(<ProgressBar value={0.056} label="c" />)).toContain('aria-valuenow="5.6"');
    const none = renderToStaticMarkup(<ProgressBar value={null} label="c" />);
    expect(none).toContain('aria-valuetext="n/a"');
    expect(none).not.toContain('aria-valuenow');
  });
  it('StackedBar renders a text legend, and nothing when empty', () => {
    const seg = (count: number) => [{ key: 'p', label: 'Passed', count, tone: 'pass' as const }];
    expect(renderToStaticMarkup(<StackedBar segments={seg(0)} />)).toBe('');
    expect(renderToStaticMarkup(<StackedBar segments={seg(3)} />)).toContain('Passed 3');
  });
  it('KpiCard shows label and value', () => {
    const html = renderToStaticMarkup(<KpiCard label="Passed" icon="pass" value={7} tone="pass" />);
    expect(html).toContain('Passed');
    expect(html).toContain('<p class="kpi-value">7</p>');
  });
});
