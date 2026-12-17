import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SecurityPanel } from './SecurityPanel.js';

describe('SecurityPanel', () => {
  it('lists environments and credential labels from the API data only', () => {
    const html = renderToStaticMarkup(
      <SecurityPanel
        environments={[{ id: 'a', label: 'Fallback', status: 'enabled', verification: 'synthetic-fallback', mode: 'offline', origin: 'http://127.0.0.1:4010', allowedMethods: ['GET', 'POST'] }]}
        credentials={[{ id: 'cred-secret-id', label: 'Demo token' }]}
        health={{ kind: 'loading' }}
      />,
    );
    expect(html).toContain('Fallback');
    expect(html).toContain('http://127.0.0.1:4010');
    expect(html).toContain('GET, POST');
    expect(html).toContain('<li>Demo token</li>');
    expect(html).not.toContain('cred-secret-id');
    expect(html).toContain('Theme preference is the only value stored in the browser.');
  });
  it('states the data source and that there is no in-app AI', () => {
    const html = renderToStaticMarkup(
      <SecurityPanel
        environments={[]}
        credentials={[]}
        health={{ kind: 'ok', health: { status: 'ok', service: 'secure-ai-api-test-studio', version: '0.1.0', timestamp: '2026-01-01T00:00:00.000Z', modes: { dataSource: 'fallback' } } }}
      />,
    );
    expect(html).toContain('<p>Data source: fallback</p>');
    expect(html).toContain('In-app AI: none. Claude Code connects through the MCP server (docs/claude-code-mcp.md).');
    expect(html).not.toContain('AI mode');
  });
  it('renders AuthManagerPanel slot', () => {
    const html = renderToStaticMarkup(<SecurityPanel environments={[]} credentials={[]} health={{ kind: 'loading' }} authSlot={<div id="auth-slot">Authentication</div>} />);
    expect(html).toContain('id="auth-slot"');
    expect(renderToStaticMarkup(<SecurityPanel environments={[]} credentials={[]} health={{ kind: 'loading' }} />)).not.toContain('auth-slot');
  });
});
