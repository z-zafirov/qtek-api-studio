import type { ApiOperation, OperationAuthCheck } from '@studio/contracts';
import { Icon, type IconName } from './ui/Icon.js';
import { StatusBadge, type BadgeTone } from './ui/StatusBadge.js';

export interface OperationAuthBadgesProps {
  operation: ApiOperation;
  check?: OperationAuthCheck;
  compact?: boolean;
}

interface Badge {
  label: string;
  tone: BadgeTone;
  icon: IconName;
  title?: string;
}

export function authBadges(operation: ApiOperation, check?: OperationAuthCheck): Badge[] {
  const badges: Badge[] = [
    operation.requiresAuth
      ? operation.authOptional
        ? { label: 'Optional auth', tone: 'neutral', icon: 'unlock' }
        : { label: 'Requires auth', tone: 'security', icon: 'lock' }
      : { label: 'Public', tone: 'neutral', icon: 'unlock' },
  ];
  if (check === undefined) return badges;
  if (check.hasProfile) badges.push({ label: 'Has profile', tone: 'security', icon: 'shield' });
  if (check.authenticated) badges.push({ label: 'Authenticated', tone: 'pass', icon: 'pass' });
  const hard = check.blocked.filter((b) => b.reason !== 'confirmation-required');
  if (hard.length > 0) {
    badges.push({ label: `Blocked: ${hard[0]?.message ?? ''}`, tone: 'blocked', icon: 'error', title: hard.map((b) => b.message).join('; ') });
  } else if (check.blocked.length > 0 || check.needsConfirmation) {
    badges.push({ label: 'Needs confirmation', tone: 'warn', icon: 'error' });
  }
  if (check.authorized && check.blocked.length === 0) badges.push({ label: 'Authorized', tone: 'pass', icon: 'check-all' });
  return badges;
}

export function OperationAuthBadges({ operation, check, compact = false }: OperationAuthBadgesProps) {
  return (
    <span className="auth-badges">
      {authBadges(operation, check).map((b) =>
        compact ? (
          <span key={b.label} className={`auth-icon tone-${b.tone}`} role="img" aria-label={b.label} title={b.title ?? b.label}>
            <Icon name={b.icon} size={12} />
          </span>
        ) : (
          <span key={b.label} {...(b.title === undefined ? {} : { title: b.title })}>
            <StatusBadge tone={b.tone}>{b.label}</StatusBadge>
          </span>
        ),
      )}
    </span>
  );
}
