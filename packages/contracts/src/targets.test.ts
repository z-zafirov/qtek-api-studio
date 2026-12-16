import { describe, expect, it } from 'vitest';
import { EnvironmentSummarySchema, TargetConfigSchema, TargetRegistrySchema } from './targets.js';

const base = { id: 't-1', label: 'T', status: 'disabled', verification: 'synthetic-fallback' };

describe('TargetConfigSchema', () => {
  it('rejects an enabled target without an origin', () => {
    expect(TargetConfigSchema.safeParse({ ...base, status: 'enabled' }).success).toBe(false);
  });
  it('rejects an unverified target with an origin', () => {
    expect(
      TargetConfigSchema.safeParse({ ...base, verification: 'unverified', origin: 'http://127.0.0.1:1' }).success,
    ).toBe(false);
  });
  it('rejects enabled + unverified', () => {
    expect(TargetConfigSchema.safeParse({ ...base, status: 'enabled', verification: 'unverified' }).success).toBe(false);
  });
  it.each(['http://127.0.0.1:1/path', 'http://127.0.0.1:1/?q=1', 'http://u:p@127.0.0.1:1', 'ftp://127.0.0.1:1', 'http://127.0.0.1:1/#h'])(
    'rejects origin %s',
    (origin) => {
      expect(TargetConfigSchema.safeParse({ ...base, origin }).success).toBe(false);
    },
  );
  it('rejects a non-canonical origin', () => {
    expect(TargetConfigSchema.safeParse({ ...base, origin: 'HTTP://Host:80/' }).success).toBe(false);
  });
  it('accepts a canonical origin and defaults allowedMethods to GET', () => {
    const r = TargetConfigSchema.parse({ ...base, status: 'enabled', origin: 'http://127.0.0.1:4010' });
    expect(r.allowedMethods).toEqual(['GET']);
  });
  it('rejects allowPrivateNetwork on a verified target and accepts it on a synthetic fallback', () => {
    const verified = { ...base, status: 'enabled', verification: 'verified', origin: 'https://a.test', allowPrivateNetwork: true };
    expect(TargetConfigSchema.safeParse(verified).success).toBe(false);
    const synthetic = { ...base, status: 'enabled', origin: 'http://127.0.0.1:4010', allowPrivateNetwork: true };
    expect(TargetConfigSchema.safeParse(synthetic).success).toBe(true);
  });
  it('rejects duplicate ids in the registry', () => {
    expect(TargetRegistrySchema.safeParse([base, base]).success).toBe(false);
  });
});

describe('EnvironmentSummarySchema', () => {
  it('accepts a summary and rejects extra keys', () => {
    const env = { id: 'a', label: 'A', status: 'enabled', verification: 'verified', mode: 'live', allowedMethods: ['GET'] };
    expect(EnvironmentSummarySchema.safeParse(env).success).toBe(true);
    expect(EnvironmentSummarySchema.safeParse({ ...env, secret: 'x' }).success).toBe(false);
  });
});
