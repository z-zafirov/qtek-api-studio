import type { TargetConfig } from '@studio/contracts';
import { TARGET_REGISTRY } from './targets.js';

export type DestinationDecision =
  | { allowed: true; targetId: string }
  | {
      allowed: false;
      reason:
        | 'INVALID_URL'
        | 'PROTOCOL_NOT_ALLOWED'
        | 'CREDENTIALS_IN_URL'
        | 'UNKNOWN_DESTINATION'
        | 'TARGET_DISABLED'
        | 'METHOD_NOT_ALLOWED';
    };

/** Deny-by-default: only an exact origin match on an enabled target is allowed. Pure; no DNS or network. */
export function evaluateDestination(
  rawUrl: string,
  method: string,
  registry: readonly TargetConfig[] = TARGET_REGISTRY,
): DestinationDecision {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'INVALID_URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { allowed: false, reason: 'PROTOCOL_NOT_ALLOWED' };
  if (url.username !== '' || url.password !== '') return { allowed: false, reason: 'CREDENTIALS_IN_URL' };
  const target = registry.find((t) => t.origin === url.origin);
  if (target === undefined) return { allowed: false, reason: 'UNKNOWN_DESTINATION' };
  if (target.status !== 'enabled') return { allowed: false, reason: 'TARGET_DISABLED' };
  if (!target.allowedMethods.includes(method.toUpperCase() as TargetConfig['allowedMethods'][number])) {
    return { allowed: false, reason: 'METHOD_NOT_ALLOWED' };
  }
  return { allowed: true, targetId: target.id };
}
