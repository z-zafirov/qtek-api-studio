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

type Match =
  | { ok: true; url: URL; target: TargetConfig }
  | { ok: false; decision: Extract<DestinationDecision, { allowed: false }> };

/** Shared URL, protocol, credentials, exact-origin and target-status checks. */
function matchTarget(rawUrl: string, registry: readonly TargetConfig[]): Match {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, decision: { allowed: false, reason: 'INVALID_URL' } };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, decision: { allowed: false, reason: 'PROTOCOL_NOT_ALLOWED' } };
  }
  if (url.username !== '' || url.password !== '') return { ok: false, decision: { allowed: false, reason: 'CREDENTIALS_IN_URL' } };
  const target = registry.find((t) => t.origin === url.origin);
  if (target === undefined) return { ok: false, decision: { allowed: false, reason: 'UNKNOWN_DESTINATION' } };
  if (target.status !== 'enabled') return { ok: false, decision: { allowed: false, reason: 'TARGET_DISABLED' } };
  return { ok: true, url, target };
}

/** Deny-by-default: only an exact origin match on an enabled target is allowed. Pure; no DNS or network. */
export function evaluateDestination(
  rawUrl: string,
  method: string,
  registry: readonly TargetConfig[] = TARGET_REGISTRY,
): DestinationDecision {
  const m = matchTarget(rawUrl, registry);
  if (!m.ok) return m.decision;
  if (!m.target.allowedMethods.includes(method.toUpperCase() as TargetConfig['allowedMethods'][number])) {
    return { allowed: false, reason: 'METHOD_NOT_ALLOWED' };
  }
  return { allowed: true, targetId: m.target.id };
}

/**
 * The narrow token exception: one POST to one exact path with no query. The target's allowedMethods are not
 * consulted, and no other POST is opened.
 */
export function evaluateTokenDestination(
  rawUrl: string,
  exception: { method: 'POST'; path: string },
  registry: readonly TargetConfig[] = TARGET_REGISTRY,
): DestinationDecision {
  const m = matchTarget(rawUrl, registry);
  if (!m.ok) return m.decision;
  if (m.url.pathname !== exception.path || m.url.search !== '') return { allowed: false, reason: 'METHOD_NOT_ALLOWED' };
  return { allowed: true, targetId: m.target.id };
}
