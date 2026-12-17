import type { ApiOperation } from '@studio/contracts';
import { useState } from 'react';
import { schemaStatuses, type AssertionFormRow } from '../state/case-form.js';

const KIND_LABEL: Record<AssertionFormRow['kind'], string> = {
  status: 'Status code',
  'json-exists': 'JSON path exists',
  'json-equals': 'JSON path equals',
  schema: 'Response matches documented schema',
};

export const EMPTY_ASSERTIONS_NOTICE = 'No assertions: this case is saved as review-required and cannot be approved or run.';

function blank(kind: AssertionFormRow['kind'], operation: ApiOperation | undefined): AssertionFormRow {
  switch (kind) {
    case 'status':
      return { kind, expected: '200' };
    case 'json-exists':
      return { kind, path: '' };
    case 'json-equals':
      return { kind, path: '', expected: '' };
    case 'schema':
      return { kind, source: 'response-schema', status: schemaStatuses(operation)[0] ?? '' };
  }
}

/** Typed rows only: a schema comes from the operation's documented response, and a path is an RFC 6901 pointer the server checks. */
export function AssertionEditor({ rows, operation, errors, readOnly, onChange }: {
  rows: AssertionFormRow[];
  operation: ApiOperation | undefined;
  errors: Record<string, string>;
  readOnly: boolean;
  onChange: (rows: AssertionFormRow[]) => void;
}) {
  const [kind, setKind] = useState<AssertionFormRow['kind']>('status');
  const statuses = schemaStatuses(operation);
  const set = (i: number, row: AssertionFormRow): void => onChange(rows.map((r, j) => (j === i ? row : r)));
  const kinds = (Object.keys(KIND_LABEL) as AssertionFormRow['kind'][]).filter((k) => k !== 'schema' || statuses.length > 0);
  return (
    <div className="assertion-editor">
      {rows.length === 0 && <p className="notice">{EMPTY_ASSERTIONS_NOTICE}</p>}
      {rows.map((row, i) => {
        const errorKey = row.kind === 'schema' ? `assertions.${i}.status` : `assertions.${i}.expected`;
        const error = errors[errorKey] ?? errors[`assertions.${i}`] ?? errors[`assertions.${i}.path`];
        const describedBy = error === undefined ? undefined : `assertion-${i}-error`;
        return (
          <div className="field assertion-row" key={i}>
            <strong>{KIND_LABEL[row.kind]}</strong>
            {row.kind === 'status' && (
              <input type="text" inputMode="numeric" aria-label={`Assertion ${i + 1} expected status`} aria-describedby={describedBy} value={row.expected} readOnly={readOnly} onChange={(e) => set(i, { ...row, expected: e.target.value })} />
            )}
            {(row.kind === 'json-exists' || row.kind === 'json-equals') && (
              <input type="text" aria-label={`Assertion ${i + 1} JSON pointer`} placeholder="/data/id" aria-describedby={describedBy} value={row.path} readOnly={readOnly} onChange={(e) => set(i, { ...row, path: e.target.value })} />
            )}
            {row.kind === 'json-equals' && (
              <input type="text" aria-label={`Assertion ${i + 1} expected JSON value`} placeholder='"abc" or 42' aria-describedby={describedBy} value={row.expected} readOnly={readOnly} onChange={(e) => set(i, { ...row, expected: e.target.value })} />
            )}
            {row.kind === 'schema' && (
              <select aria-label={`Assertion ${i + 1} documented response`} aria-describedby={describedBy} value={row.status} disabled={readOnly} onChange={(e) => set(i, { ...row, status: e.target.value })}>
                {row.status === '' && <option value="">Choose a documented response</option>}
                {statuses.map((s) => (
                  <option key={s} value={s}>{`Response ${s}`}</option>
                ))}
              </select>
            )}
            {!readOnly && (
              <button type="button" aria-label={`Remove assertion ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                Remove
              </button>
            )}
            {error !== undefined && (
              <p className="error" id={`assertion-${i}-error`}>
                {error}
              </p>
            )}
          </div>
        );
      })}
      {!readOnly && (
        <div className="assertion-add">
          <select aria-label="Assertion kind" value={kind} onChange={(e) => setKind(e.target.value as AssertionFormRow['kind'])}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => onChange([...rows, blank(kind, operation)])}>
            Add assertion
          </button>
        </div>
      )}
    </div>
  );
}
