import type { ExportCase } from '@studio/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { copyText, downloadName, toBlobParts } from './export-download.js';
import { ExportPanel } from './ExportPanel.js';
import { exportResponse } from './fixtures.js';

const render = (exportState: Parameters<typeof ExportPanel>[0]['exportState']): string => renderToStaticMarkup(<ExportPanel exportState={exportState} />);
const result = render({ kind: 'result', response: exportResponse });

describe('ExportPanel', () => {
  it('renders nothing before an export has been requested', () => {
    expect(render({ kind: 'idle' })).toBe('');
  });
  it('shows progress and errors', () => {
    expect(render({ kind: 'loading' })).toContain('Exporting…');
    expect(render({ kind: 'error', error: { code: 'VALIDATION_FAILED', message: 'Invalid export request' } })).toContain('VALIDATION_FAILED');
  });
  it('lists the refusal details with their path', () => {
    const html = render({ kind: 'error', error: { code: 'VALIDATION_FAILED', message: 'Invalid export request', details: [{ path: 'cases.0', message: 'Case differs' }] } });
    expect(html).toContain('cases.0: Case differs');
  });
  it('shows the source as escaped text, never as markup', () => {
    expect(result).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(result).not.toContain('<script>');
    expect(result).toMatch(/<pre[^>]*><code>/);
  });
  it('offers Copy and Download', () => {
    expect(result).toMatch(/<button[^>]*>Copy<\/button>/);
    expect(result).toMatch(/<button[^>]*>Download<\/button>/);
  });
  it('shows the FALLBACK badge, the warnings, the per-case status and the setup (env var names only)', () => {
    expect(result).toContain('FALLBACK (synthetic)');
    expect(result).toContain('skipped (not-reviewed): Case needs review');
    expect(result).toContain('skipped');
    expect(result).toContain('not-reviewed');
    expect(result).toContain('STUDIO_ENVIRONMENT_ID');
    expect(result).toContain('STUDIO_BEARER_TOKEN');
    expect(result).toContain('@playwright/test@1.66.0');
    expect(result).toContain('npx playwright test studio-charge-fallback-col-1.spec.ts');
  });
  it('labels a live export as live', () => {
    expect(render({ kind: 'result', response: { ...exportResponse, dataSource: 'live' } })).toContain('Live target');
  });
});

describe('ExportPanel stored export', () => {
  const blocked = (caseId: string, reason: ExportCase['reason'], over: Partial<ExportCase> = {}): ExportCase => ({
    ...(exportResponse.cases[1] as ExportCase),
    caseId,
    status: 'blocked',
    ...(reason === undefined ? {} : { reason }),
    ...over,
  });
  const stored = {
    ...exportResponse,
    cases: [
      blocked('tcr_aaaaaaaaaaaaaaaa', 'state-changing', { authIntent: 'configured', credentialRef: 'fallback-token' }),
      blocked('tcr_bbbbbbbbbbbbbbbb', 'revision-changed'),
      blocked('tcr_cccccccccccccccc', 'case-deleted'),
      blocked('tcr_dddddddddddddddd', 'unresolved-variable'),
      blocked('tcr_eeeeeeeeeeeeeeee', 'auth-unsupported'),
    ],
  };
  it('new blocked reasons rendered; credential reference names only', () => {
    const html = render({ kind: 'result', response: stored });
    for (const reason of ['state-changing', 'revision-changed', 'case-deleted', 'unresolved-variable', 'auth-unsupported']) expect(html).toContain(`blocked (${reason})`);
    expect(html).toContain('badge tone-blocked');
    expect(html).toContain('Credential reference: fallback-token (resolved outside this file)');
  });
});

describe('export-download', () => {
  it('downloadName keeps only safe file name characters', () => {
    expect(downloadName('studio-x.spec.ts')).toBe('studio-x.spec.ts');
    expect(downloadName('../a b/c.spec.ts')).toBe('a-b-c.spec.ts');
    expect(downloadName('')).toBe('studio-export.spec.ts');
  });
  it('copyText reports failure when the clipboard is missing or rejects, success otherwise', async () => {
    expect(await copyText(undefined, 'x')).toBe(false);
    expect(await copyText({ writeText: () => Promise.reject(new Error('denied')) }, 'x')).toBe(false);
    expect(await copyText({ writeText: () => { throw new TypeError('no'); } }, 'x')).toBe(false);
    expect(await copyText({ writeText: () => Promise.resolve() }, 'x')).toBe(true);
  });
  it('toBlobParts is the source as one text part', () => {
    expect(toBlobParts('abc')).toEqual(['abc']);
  });
});
