import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ExportView } from './ExportView.js';

describe('ExportView', () => {
  it('the Export button is disabled unless an export is possible and none is running', () => {
    const button = (canExport: boolean, exporting = false) =>
      renderToStaticMarkup(<ExportView canExport={canExport} exporting={exporting} exportState={{ kind: 'idle' }} onExport={() => undefined} />).match(
        /<button[^>]*>Export selected to Playwright<\/button>/,
      )?.[0] ?? '';
    expect(button(false)).toContain('disabled=""');
    expect(button(true, true)).toContain('disabled=""');
    expect(button(true)).not.toBe('');
    expect(button(true)).not.toContain('disabled');
  });
});
