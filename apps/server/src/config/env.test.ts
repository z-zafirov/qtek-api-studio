import { describe, expect, it } from 'vitest';
import { ConfigError, loadServerConfig } from './env.js';

describe('loadServerConfig', () => {
  it('uses safe defaults', () => {
    expect(loadServerConfig({})).toEqual({ host: '127.0.0.1', port: 3001, aiMode: 'disabled', chargeDemoEnabled: false });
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
  it('parses CHARGE_DEMO_ENABLED', () => {
    expect(loadServerConfig({ CHARGE_DEMO_ENABLED: 'true' }).chargeDemoEnabled).toBe(true);
    expect(loadServerConfig({ CHARGE_DEMO_ENABLED: 'false' }).chargeDemoEnabled).toBe(false);
  });
  it('rejects a bad CHARGE_DEMO_ENABLED without echoing it', () => {
    try {
      loadServerConfig({ CHARGE_DEMO_ENABLED: 'yes-please' });
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain('CHARGE_DEMO_ENABLED must be true or false');
      expect((err as Error).message).not.toContain('yes-please');
    }
  });
  it('reads STUDIO_AUTH_CONFIG', () => {
    expect(loadServerConfig({ STUDIO_AUTH_CONFIG: '/etc/studio/auth.json' }).authConfigPath).toBe('/etc/studio/auth.json');
    expect(loadServerConfig({ STUDIO_AUTH_CONFIG: '' }).authConfigPath).toBeUndefined();
    expect('authConfigPath' in loadServerConfig({})).toBe(false);
  });
});
