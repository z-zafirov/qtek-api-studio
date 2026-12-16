import { TargetRegistrySchema, type EnvironmentSummary, type TargetConfig } from '@studio/contracts';
import type { ServerConfig } from '../../config/env.js';

/**
 * Port 4010 is reserved for the W1 local fallback execution; nothing listens there in W0.
 * The Charge entry carries no origin: no URL is ever guessed for an unverified target.
 */
export const TARGET_REGISTRY: readonly TargetConfig[] = TargetRegistrySchema.parse([
  {
    id: 'charge-fallback',
    label: 'Charge-like synthetic FALLBACK (local)',
    status: 'enabled',
    verification: 'synthetic-fallback',
    origin: 'http://127.0.0.1:4010',
    allowedMethods: ['GET'],
  },
  {
    id: 'qacraft-charge',
    label: 'QACraft Charge — UNVERIFIED (awaiting E2 contract)',
    status: 'disabled',
    verification: 'unverified',
  },
]);

export const CHARGE_DEMO_ORIGIN = 'https://charge-api.qacraft.org';
const FALLBACK_ORIGIN = 'http://127.0.0.1:4010';

type ChargeFlag = Pick<ServerConfig, 'chargeDemoEnabled'>;

/** API execution environments. Live targets are limited to safe methods; the local synthetic fixture allows all non-TRACE. */
export function buildExecutionRegistry(config: ChargeFlag): readonly TargetConfig[] {
  const targets: unknown[] = TARGET_REGISTRY.map((t) =>
    t.id === 'charge-fallback'
      ? { ...t, allowedMethods: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'], allowPrivateNetwork: true }
      : t,
  );
  if (config.chargeDemoEnabled) {
    targets.push({
      id: 'charge-demo',
      label: 'QACraft Charge Demo',
      status: 'enabled',
      verification: 'verified',
      origin: CHARGE_DEMO_ORIGIN,
      allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
      notes: 'verified by W1 live discovery 2026-12-16; not the E2 contract',
    });
  }
  return TargetRegistrySchema.parse(targets);
}

/** Origins allowed for specification and Swagger UI retrieval. Separate from the execution registry. */
export function buildSpecSourceRegistry(config: ChargeFlag): readonly TargetConfig[] {
  const targets: unknown[] = [
    {
      id: 'charge-fallback-spec',
      label: 'Charge-like synthetic FALLBACK specification (local)',
      status: 'enabled',
      verification: 'synthetic-fallback',
      origin: FALLBACK_ORIGIN,
      allowedMethods: ['GET'],
      allowPrivateNetwork: true,
    },
  ];
  if (config.chargeDemoEnabled) {
    targets.push({
      id: 'charge-docs',
      label: 'QACraft Charge Demo documentation',
      status: 'enabled',
      verification: 'verified',
      origin: CHARGE_DEMO_ORIGIN,
      allowedMethods: ['GET'],
      notes: 'verified by W1 live discovery 2026-12-16; not the E2 contract',
    });
  }
  return TargetRegistrySchema.parse(targets);
}

export function toEnvironmentSummary(t: TargetConfig): EnvironmentSummary {
  return {
    id: t.id,
    label: t.label,
    status: t.status,
    verification: t.verification,
    mode: t.verification === 'synthetic-fallback' ? 'offline' : 'live',
    ...(t.origin === undefined ? {} : { origin: t.origin }),
    allowedMethods: [...t.allowedMethods],
  };
}

/**
 * E4-approved internal AI endpoints only; never public. Empty: no E4 handoff exists, so `AI_MODE=live` stays refused.
 * Never merge it into the execution registry: `/api/environments` and the Playwright export list every enabled execution entry.
 */
export function buildAiProviderRegistry(): TargetConfig[] {
  return TargetRegistrySchema.parse([]);
}
