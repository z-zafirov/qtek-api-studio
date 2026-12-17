import type { HttpMethod } from '@studio/contracts';
import type { ReactNode } from 'react';
import { Dialog } from './ui/Dialog.js';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  tone: 'danger' | 'default';
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ open, title, body, confirmLabel, tone, onConfirm, onCancel }: ConfirmDialogProps) {
  if (!open) return null;
  return (
    <Dialog
      open={open}
      title={title}
      variant="modal"
      tone={tone}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    >
      {body}
    </Dialog>
  );
}

/** Deleting a definition sends no request to the API; the wording says so and never offers a bare "DELETE" button. */
export function DeleteDefinitionConfirm({ open, name, revision, method, onConfirm, onCancel }: {
  open: boolean;
  name: string;
  revision: number;
  method: HttpMethod | undefined;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      title="Delete test definition?"
      tone="danger"
      confirmLabel="Delete test definition"
      onConfirm={onConfirm}
      onCancel={onCancel}
      body={
        <>
          <p>
            {`'${name}' (rev ${revision}) will be removed from the Studio's test repository. This does not send any request to the API and does not delete any API resource. Past run reports keep their snapshot.`}
          </p>
          {method === 'DELETE' && <p>Its request is an API DELETE; deleting the definition does not execute it.</p>}
        </>
      }
    />
  );
}
