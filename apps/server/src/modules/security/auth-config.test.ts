import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../../config/env.js';
import { createProfileCredentialStore, loadAuthConfig, readSecret } from './auth-config.js';
import { buildExecutionRegistry } from './targets.js';

const registry = buildExecutionRegistry({ chargeDemoEnabled: true });
const FIXTURE = new URL('../../../../../fixtures/fallback/auth-config.fallback.json', import.meta.url);
const fixtureJson = (): { profiles: Record<string, unknown>[]; rules: Record<string, unknown>[] } =>
  JSON.parse(readFileSync(FIXTURE, 'utf8')) as { profiles: Record<string, unknown>[]; rules: Record<string, unknown>[] };

function write(obj: unknown): string {
  const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'auth-config-'));
  const file = join(dir, 'auth.json');
  writeFileSync(file, JSON.stringify(obj));
  return file;
}

describe('loadAuthConfig', () => {
  it('unset path yields no profiles and no rules', () => {
    const cfg = loadAuthConfig(undefined, registry, {});
    expect(cfg.profiles).toEqual([]);
    expect(cfg.rules).toEqual([]);
  });

  it('fixture config parses against the fallback registry', () => {
    const cfg = loadAuthConfig(FIXTURE.pathname, registry, {});
    expect(cfg.profiles.map((p) => p.id)).toEqual(['fallback-token', 'fallback-basic']);
    expect(cfg.rules).toHaveLength(2);
  });

  it('rejects unknown env/profile and duplicated ids', () => {
    const badEnv = fixtureJson();
    badEnv.profiles[1] = { ...badEnv.profiles[1], environmentId: 'nope' };
    expect(() => loadAuthConfig(write(badEnv), registry, {})).toThrow(ConfigError);

    const badProfile = fixtureJson();
    badProfile.rules[0] = { ...badProfile.rules[0], credentialRefs: ['ghost'] };
    expect(() => loadAuthConfig(write(badProfile), registry, {})).toThrow(/ghost/);

    const badRuleEnv = fixtureJson();
    badRuleEnv.rules[0] = { ...badRuleEnv.rules[0], environmentId: 'nope' };
    expect(() => loadAuthConfig(write(badRuleEnv), registry, {})).toThrow(ConfigError);

    const dupProfile = fixtureJson();
    dupProfile.profiles[1] = { ...dupProfile.profiles[1], id: 'fallback-token' };
    expect(() => loadAuthConfig(write(dupProfile), registry, {})).toThrow(/duplicate/i);

    const dupRule = fixtureJson();
    dupRule.rules[1] = { ...dupRule.rules[1], id: dupRule.rules[0]?.['id'] };
    expect(() => loadAuthConfig(write(dupRule), registry, {})).toThrow(/duplicate/i);
  });

  it('rejects invalid JSON, schema violations, the anonymous id and bad env names', () => {
    const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'auth-config-'));
    const file = join(dir, 'bad.json');
    writeFileSync(file, '{not json');
    expect(() => loadAuthConfig(file, registry, {})).toThrow(ConfigError);
    expect(() => loadAuthConfig(join(dir, 'missing.json'), registry, {})).toThrow(ConfigError);

    const anon = fixtureJson();
    anon.profiles[1] = { ...anon.profiles[1], id: 'anonymous' };
    expect(() => loadAuthConfig(write(anon), registry, {})).toThrow(ConfigError);

    const lower = fixtureJson();
    lower.profiles[1] = { ...lower.profiles[1], usernameEnv: 'lower_case' };
    expect(() => loadAuthConfig(write(lower), registry, {})).toThrow(ConfigError);

    expect(() => loadAuthConfig(write({ profiles: [], rules: [], extra: 1 }), registry, {})).toThrow(ConfigError);
  });

  it('refuses a rule whose method the environment does not allow (charge-demo POST)', () => {
    const cfg = fixtureJson();
    cfg.profiles[1] = { ...cfg.profiles[1], environmentId: 'charge-demo' };
    cfg.rules = [
      {
        id: 'demo-post',
        environmentId: 'charge-demo',
        api: { title: 'x', version: '1' },
        operations: [{ method: 'POST', path: '/x' }],
        credentialRefs: ['fallback-basic'],
        note: 'n',
      },
    ];
    expect(() => loadAuthConfig(write(cfg), registry, {})).toThrow(/POST/);
  });

  it('missing env var becomes a configError naming the variable, not a value', () => {
    const value = randomBytes(8).toString('hex');
    const cfg = loadAuthConfig(FIXTURE.pathname, registry, { FALLBACK_AUTH_USERNAME: value });
    const errs = cfg.configErrors['fallback-token'] ?? [];
    expect(errs).toEqual(['FALLBACK_AUTH_PASSWORD is not set']);
    expect(JSON.stringify(cfg.configErrors)).not.toContain(value);
    const ok = loadAuthConfig(FIXTURE.pathname, registry, {
      FALLBACK_AUTH_USERNAME: value,
      FALLBACK_AUTH_PASSWORD: value,
    });
    expect(ok.configErrors).toEqual({});
  });
});

describe('readSecret / profile store', () => {
  it('reads at use time and treats empty as unset', () => {
    expect(readSecret({ FALLBACK_AUTH_PASSWORD: 'v' }, 'FALLBACK_AUTH_PASSWORD')).toBe('v');
    expect(readSecret({ FALLBACK_AUTH_PASSWORD: '' }, 'FALLBACK_AUTH_PASSWORD')).toBeUndefined();
    expect(readSecret({}, 'FALLBACK_AUTH_PASSWORD')).toBeUndefined();
  });

  it('lists profile id and label only', () => {
    const cfg = loadAuthConfig(FIXTURE.pathname, registry, {});
    const store = createProfileCredentialStore(cfg.profiles);
    expect(store.listRefs()).toEqual([
      { id: 'fallback-token', label: 'FALLBACK token login (synthetic)' },
      { id: 'fallback-basic', label: 'FALLBACK basic login (synthetic)' },
    ]);
    expect(store.has('fallback-basic')).toBe(true);
    expect(store.has('x')).toBe(false);
    expect(Object.keys(store).sort()).toEqual(['has', 'listRefs']);
  });
});
