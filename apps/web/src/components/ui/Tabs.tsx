import type { KeyboardEvent, ReactNode } from 'react';

export interface TabsProps<T extends string> {
  label: string;
  tabs: readonly { id: T; label: string; count?: number }[];
  active: T;
  idPrefix: string;
  /** Set when every tab controls one shared region instead of its own `{idPrefix}-{id}-panel`. */
  panelId?: string;
  onChange: (id: T) => void;
}

export function Tabs<T extends string>({ label, tabs, active, idPrefix, panelId, onChange }: TabsProps<T>) {
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    const at = tabs.findIndex((t) => t.id === active);
    const to =
      e.key === 'ArrowRight' ? (at + 1) % tabs.length
      : e.key === 'ArrowLeft' ? (at + tabs.length - 1) % tabs.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? tabs.length - 1
      : -1;
    const next = tabs[to];
    if (next === undefined) return;
    e.preventDefault();
    onChange(next.id);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[to]?.focus();
  }
  return (
    <div className="tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`${idPrefix}-${t.id}-tab`}
          aria-selected={t.id === active}
          aria-controls={panelId ?? `${idPrefix}-${t.id}-panel`}
          tabIndex={t.id === active ? 0 : -1}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Every panel stays in the DOM; inactive ones are `hidden`, so they are neither visible nor in the a11y tree. */
export function TabPanel({ id, idPrefix, active, children }: { id: string; idPrefix: string; active: boolean; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-${id}-panel`} aria-labelledby={`${idPrefix}-${id}-tab`} hidden={!active}>
      {children}
    </div>
  );
}
