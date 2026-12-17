import type { ReactNode } from 'react';

export type BadgeTone = 'pass' | 'fail' | 'warn' | 'skip' | 'blocked' | 'draft' | 'security' | 'neutral';

export function StatusBadge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  return <span className={`badge tone-${tone}`}>{children}</span>;
}
