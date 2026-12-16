import { TargetRegistrySchema } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { evaluateDestination } from './target-policy.js';
import {
  CHARGE_DEMO_ORIGIN,
  TARGET_REGISTRY,
  buildAiProviderRegistry,
  buildExecutionRegistry,
  buildSpecSourceRegistry,
  toEnvironmentSummary,
} from './targets.js';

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

describe('registries', () => {
  const off = { chargeDemoEnabled: false };
  const on = { chargeDemoEnabled: true };
  it('with the flag off enables only the fallback and no qacraft origin', () => {
    for (const registry of [buildExecutionRegistry(off), buildSpecSourceRegistry(off)]) {
      expect(TargetRegistrySchema.safeParse(registry).success).toBe(true);
      for (const t of registry) expect(t.origin ?? '').not.toContain('qacraft');
    }
    expect(buildExecutionRegistry(off).filter((t) => t.status === 'enabled').map((t) => t.id)).toEqual(['charge-fallback']);
    expect(buildExecutionRegistry(off).find((t) => t.id === 'charge-fallback')).toMatchObject({
      allowPrivateNetwork: true,
      allowedMethods: expect.arrayContaining(['POST', 'DELETE']) as unknown,
    });
  });
  it('with the flag on adds a verified GET/HEAD/OPTIONS charge-demo and keeps qacraft-charge disabled', () => {
    const exec = buildExecutionRegistry(on);
    expect(exec.find((t) => t.id === 'charge-demo')).toMatchObject({
      status: 'enabled',
      verification: 'verified',
      origin: CHARGE_DEMO_ORIGIN,
      allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    });
    expect(exec.find((t) => t.id === 'qacraft-charge')).toMatchObject({ status: 'disabled' });
    expect(buildSpecSourceRegistry(on).map((t) => t.id)).toEqual(['charge-fallback-spec', 'charge-docs']);
  });
  it('keeps the spec-source and execution registries distinct', () => {
    const url = `${CHARGE_DEMO_ORIGIN}/openapi.json`;
    expect(evaluateDestination(url, 'GET', buildExecutionRegistry(on))).toEqual({ allowed: true, targetId: 'charge-demo' });
    expect(evaluateDestination(url, 'GET', buildSpecSourceRegistry(on))).toEqual({ allowed: true, targetId: 'charge-docs' });
    expect(evaluateDestination('http://127.0.0.1:4010/x', 'GET', buildSpecSourceRegistry(off))).toMatchObject({
      targetId: 'charge-fallback-spec',
    });
  });
  it('summarises offline exactly for synthetic fallbacks', () => {
    const summaries = buildExecutionRegistry(on).map(toEnvironmentSummary);
    expect(summaries.find((s) => s.id === 'charge-fallback')?.mode).toBe('offline');
    expect(summaries.find((s) => s.id === 'charge-demo')?.mode).toBe('live');
    expect(summaries.find((s) => s.id === 'qacraft-charge')).toMatchObject({ status: 'disabled' });
  });
});

describe('buildAiProviderRegistry', () => {
  it('is empty: no AI provider is approved (D-24) and none is ever part of the execution registry', () => {
    expect(buildAiProviderRegistry()).toEqual([]);
    expect(buildExecutionRegistry({ chargeDemoEnabled: true }).map((t) => t.id)).not.toContain('ai-provider');
  });
});
