import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ExportView } from './ExportView.js';

const render = (selectedCount: number, exporting = false): string =>
  renderToStaticMarkup(<ExportView selectedCount={selectedCount} exporting={exporting} exportState={{ kind: 'idle' }} onExport={() => undefined} />);
const button = (html: string): string => html.match(/<button[^>]*>Export selected to Playwright<\/button>/)?.[0] ?? '';

describe('ExportView', () => {
  it('the Export button is disabled unless 1 to 20 cases are selected and no export is running', () => {
    expect(button(render(0))).toContain('disabled=""');
    expect(button(render(3, true))).toContain('disabled=""');
    expect(button(render(3))).not.toBe('');
    expect(button(render(3))).not.toContain('disabled');
    expect(button(render(20))).not.toContain('disabled');
  });
  it('disabled over 20 with exact count', () => {
    const html = render(21);
    expect(button(html)).toContain('disabled=""');
    expect(html).toContain('Export takes at most 20 cases; 21 selected');
    expect(render(20)).not.toContain('Export takes at most');
  });
  it('says how many stored cases are selected', () => {
    expect(render(3)).toContain('3 stored cases selected');
    expect(render(0)).toContain('Select stored cases in Test Designer');
  });
});
