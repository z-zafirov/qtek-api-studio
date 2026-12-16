import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImportPanel, type ImportPanelProps } from './ImportPanel.js';

const noop = (): void => undefined;
const base: ImportPanelProps = {
  mode: 'swagger-ui-url',
  url: '',
  status: { kind: 'idle' },
  onModeChange: noop,
  onUrlChange: noop,
  onImportUrl: noop,
  onFile: noop,
};

describe('ImportPanel', () => {
  it('offers the three modes and the placeholder URL without auto-filling it', () => {
    const html = renderToStaticMarkup(<ImportPanel {...base} />);
    for (const label of ['Swagger UI URL', 'OpenAPI URL', 'File']) expect(html).toContain(label);
    expect(html).toContain('placeholder="https://charge-api.qacraft.org/docs"');
    expect(html).not.toContain('value="https://charge');
  });
  it('shows the file input restrictions', () => {
    expect(renderToStaticMarkup(<ImportPanel {...base} mode="file" />)).toContain('accept=".json,.yaml,.yml"');
  });
  it('shows the success line', () => {
    const html = renderToStaticMarkup(
      <ImportPanel {...base} status={{ kind: 'ok', title: 'Charge', version: '1.0.0', operationCount: 18, dataClass: 'live', warnings: [] }} />,
    );
    expect(html).toContain('Imported Charge v1.0.0 — 18 operations (live)');
  });
  it('lists the error code, message and details', () => {
    const html = renderToStaticMarkup(
      <ImportPanel {...base} status={{ kind: 'error', error: { code: 'SPEC_INVALID', message: 'bad doc', details: [{ path: '/info', message: 'missing title' }] } }} />,
    );
    expect(html).toContain('SPEC_INVALID');
    expect(html).toContain('bad doc');
    expect(html).toContain('/info: missing title');
  });
});
