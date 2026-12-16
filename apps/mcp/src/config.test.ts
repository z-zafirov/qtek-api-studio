import { describe, expect, it } from 'vitest';
import { McpConfigError, loadMcpConfig } from './config.js';

const MESSAGE = 'STUDIO_URL must be a loopback http origin such as http://127.0.0.1:3001';

describe('loadMcpConfig', () => {
  it('defaults to the local Studio', () => {
    expect(loadMcpConfig({})).toEqual({ studioUrl: 'http://127.0.0.1:3001' });
  });
  it.each(['http://localhost:3101', 'http://[::1]:3001'])('accepts %s', (url) => {
    expect(loadMcpConfig({ STUDIO_URL: url }).studioUrl).toBe(url);
  });
  it('strips a trailing slash', () => {
    expect(loadMcpConfig({ STUDIO_URL: 'http://127.0.0.1:3001/' }).studioUrl).toBe('http://127.0.0.1:3001');
  });
  it.each([
    'https://127.0.0.1:3001',
    'http://10.0.0.5:3001',
    'http://example.com',
    'http://user:pw@127.0.0.1:3001',
    'http://127.0.0.1:3001/api',
    'http://127.0.0.1.nip.io:3001',
    'http://127.0.0.1:3001?x=1',
    'http://127.0.0.1:3001#x',
    'not a url',
  ])('refuses %s', (url) => {
    expect(() => loadMcpConfig({ STUDIO_URL: url })).toThrow(new McpConfigError(MESSAGE));
  });
});
