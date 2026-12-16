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
});
