import { TargetRegistrySchema, type TargetConfig } from '@studio/contracts';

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
