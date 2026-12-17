import type { ExecutionResult } from '@studio/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ExecutionState, ResponseTab } from '../state/studio-state.js';
import { ResponseViewer, tabContent } from './ResponseViewer.js';

const request = {
  method: 'GET' as const,
  pathTemplate: '/x',
  url: 'http://127.0.0.1:4010/x',
  environmentId: 'charge-fallback',
  pathParams: {},
  queryParams: {},
  headers: {},
};
const response = (over: Partial<Extract<ExecutionResult, { outcome: 'response' }>>): ExecutionState => ({
  kind: 'result',
  result: { outcome: 'response', request, statusCode: 200, statusText: 'OK', durationMs: 12.4, contentType: 'application/json', safeHeaders: { 'content-type': 'application/json' }, body: { kind: 'empty' }, ...over },
});
const render = (execution: ExecutionState, responseTab: ResponseTab = 'pretty'): string =>
  renderToStaticMarkup(<ResponseViewer execution={execution} responseTab={responseTab} onResponseTabChange={() => undefined} />);

describe('ResponseViewer', () => {
  it('renders the empty and loading states', () => {
    expect(render({ kind: 'idle' })).toContain('No response yet');
    expect(render({ kind: 'loading' })).toContain('Sending…');
  });
  it('renders a 404 as a response with status, duration and headers', () => {
    const html = render(response({ statusCode: 404, statusText: 'Not Found' }));
    expect(html).toContain('404 Not Found');
    expect(html).toContain('12 ms');
    expect(html).toContain('content-type');
    expect(html).not.toContain('role="alert"');
  });
  it('pretty-prints JSON', () => {
    expect(render(response({ body: { kind: 'json', value: { a: 1 } } }))).toContain('{\n  &quot;a&quot;: 1\n}');
  });
  it('escapes HTML in text bodies', () => {
    const html = render(response({ body: { kind: 'text', value: '<script>alert(1)</script>' } }));
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });
  it('shows redirects and binary sizes', () => {
    expect(render(response({ statusCode: 302, statusText: 'Found', redirectBlocked: { location: '/next' } }))).toContain('Redirect not followed: Location /next');
    expect(render(response({ body: { kind: 'binary', bytes: 42 } }))).toContain('42 bytes');
  });
  it('renders transport errors and error envelopes', () => {
    const transport = render({ kind: 'result', result: { outcome: 'transport-error', request, durationMs: 50, error: { code: 'TIMEOUT', message: 'Request timed out' } } });
    expect(transport).toContain('TIMEOUT');
    expect(transport).toContain('Request timed out');
    const envelope = render({ kind: 'error', error: { code: 'VALIDATION_FAILED', message: 'bad', details: [{ path: 'pathParams.id', message: 'missing' }] } });
    expect(envelope).toContain('VALIDATION_FAILED');
    expect(envelope).toContain('pathParams.id: missing');
  });
  it('offers Pretty, Raw and Headers tabs and a Copy button, hiding inactive panels', () => {
    const html = render(response({ body: { kind: 'json', value: { a: 1 } } }));
    for (const label of ['Pretty', 'Raw', 'Headers']) expect(html).toContain(`>${label}</button>`);
    expect(html).toContain('<pre class="body">{&quot;a&quot;:1}</pre>');
    expect(html).toMatch(/id="response-headers-panel"[^>]*hidden=""/);
    expect(html).not.toMatch(/id="response-pretty-panel"[^>]*hidden/);
    expect(html).toMatch(/<button[^>]*>Copy<\/button>/);
    expect(render(response({}), 'headers')).not.toMatch(/id="response-headers-panel"[^>]*hidden/);
  });
  it('copies what the active tab shows, built only from server body and safe headers', () => {
    const result = response({ safeHeaders: { 'content-type': 'application/json', 'x-a': '1' }, body: { kind: 'json', value: { a: 1 } } });
    if (result.kind !== 'result' || result.result.outcome !== 'response') throw new Error('fixture');
    expect(tabContent(result.result, 'raw')).toBe('{"a":1}');
    expect(tabContent(result.result, 'pretty')).toBe('{\n  "a": 1\n}');
    expect(tabContent(result.result, 'headers')).toBe('content-type: application/json\nx-a: 1');
  });
  it('error with reason shows policy block line', () => {
    const html = render({ kind: 'error', error: { code: 'POLICY_BLOCKED', message: 'Blocked', reason: 'confirmation-required' } });
    expect(html).toContain('POLICY_BLOCKED');
    expect(html).toContain('Blocked by policy (confirmation-required)');
    expect(render({ kind: 'error', error: { code: 'X', message: 'm' } })).not.toContain('Blocked by policy');
  });
});
