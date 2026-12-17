import { useEffect, useId, useRef, type ReactNode } from 'react';

export function Dialog({ open, title, variant, tone = 'default', onClose, footer, children, labelledBy }: {
  open: boolean;
  title: string;
  variant: 'modal' | 'drawer';
  tone?: 'default' | 'security' | 'danger';
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  labelledBy?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const generated = useId();
  const headingId = labelledBy ?? `${generated}-title`;

  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      // On the client only showModal() opens it (an `open` attribute would skip the modal state); markup renders keep the attribute.
      open={typeof window === 'undefined' ? open : undefined}
      aria-modal="true"
      aria-labelledby={headingId}
      className={`dialog dialog-${variant} tone-${tone}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="dialog-head">
        <h2 id={headingId}>{title}</h2>
      </header>
      <div className="dialog-body">{children}</div>
      {footer !== undefined && <footer className="dialog-foot">{footer}</footer>}
    </dialog>
  );
}
