import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon.js';

export function Card({ title, icon, actions, className, children }: { title?: string; icon?: IconName; actions?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={className === undefined ? 'card' : `card ${className}`}>
      {title !== undefined && (
        <header className="card-head">
          <h2>
            {icon !== undefined && <Icon name={icon} />}
            {title}
          </h2>
          {actions}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function KpiCard({ label, icon, value, tone, hint }: { label: string; icon: IconName; value: string | number; tone: 'pass' | 'fail' | 'accent' | 'neutral'; hint?: string }) {
  return (
    <div className={`kpi ${tone}`}>
      <p className="kpi-label">
        <Icon name={icon} />
        {label}
      </p>
      <p className="kpi-value">{value}</p>
      {hint !== undefined && <p className="muted">{hint}</p>}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  );
}
