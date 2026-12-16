import { TargetRegistrySchema } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { TARGET_REGISTRY } from './targets.js';

describe('TARGET_REGISTRY', () => {
  it('parses', () => {
    expect(TargetRegistrySchema.safeParse(TARGET_REGISTRY).success).toBe(true);
  });
  it('keeps the Charge target disabled, unverified and without an origin', () => {
    const charge = TARGET_REGISTRY.find((t) => t.id === 'qacraft-charge');
    expect(charge).toMatchObject({ status: 'disabled', verification: 'unverified' });
    expect(charge?.origin).toBeUndefined();
  });
  it('enables only the synthetic fallback', () => {
    expect(TARGET_REGISTRY.filter((t) => t.status === 'enabled').map((t) => t.id)).toEqual(['charge-fallback']);
  });
  it('never carries a qacraft origin', () => {
    for (const t of TARGET_REGISTRY) expect(t.origin ?? '').not.toContain('qacraft');
  });
});
