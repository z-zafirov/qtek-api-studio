import { describe, expect, it } from 'vitest';
import { ConfigError, loadServerConfig } from './env.js';

describe('loadServerConfig', () => {
  it('uses safe defaults', () => {
    expect(loadServerConfig({})).toEqual({ host: '127.0.0.1', port: 3001, aiMode: 'disabled' });
  });
  it.each(['abc', '70000', '0'])('rejects PORT=%s', (PORT) => {
    expect(() => loadServerConfig({ PORT })).toThrow(ConfigError);
  });
  it('refuses AI_MODE=live with the approved-provider message', () => {
    expect(() => loadServerConfig({ AI_MODE: 'live' })).toThrow(
      'AI_MODE=live requires an approved corporate AI provider; none is configured in W0',
    );
  });
  it('accepts AI_MODE=mock', () => {
    expect(loadServerConfig({ AI_MODE: 'mock' }).aiMode).toBe('mock');
  });
  it('rejects unknown AI_MODE values', () => {
    expect(() => loadServerConfig({ AI_MODE: 'turbo' })).toThrow(ConfigError);
  });
  it('does not echo other env values', () => {
    try {
      loadServerConfig({ PORT: 'abc', SECRET_X: 'shh-value' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as Error).message).toMatch(/^Invalid server configuration:/);
      expect((err as Error).message).not.toContain('shh-value');
    }
  });
});
