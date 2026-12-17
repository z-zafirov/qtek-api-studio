import type { ApiCollection, AuthIntent, AuthProfileStatus, CredentialProfileSummary, Precondition, TestCategory, TestCaseIssue } from '@studio/contracts';
import { useState } from 'react';
import { isDirty, isMaterialChange, toChanges, type CaseFormState, type CaseFormValues } from '../state/case-form.js';
import { AssertionEditor } from './AssertionEditor.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { StatusBadge } from './ui/StatusBadge.js';
import { Dialog } from './ui/Dialog.js';

export interface TestCaseFormProps {
  form: CaseFormState;
  collection: ApiCollection;
  profiles: CredentialProfileSummary[];
  authStatus?: AuthProfileStatus | undefined;
  onChange: (patch: Partial<CaseFormValues>) => void;
  onValidate: () => void;
  onSave: () => void;
  onCancel: () => void;
  onApprove: () => void;
  onReset: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onReload: () => void;
}

const CATEGORIES: TestCategory[] = ['positive', 'negative', 'boundary', 'pairwise'];
const INTENTS: { value: AuthIntent; label: string }[] = [
  { value: 'configured', label: 'Use configured credential' },
  { value: 'none', label: 'No credentials' },
  { value: 'synthetic-invalid', label: 'Approved synthetic invalid credential' },
];
const TITLE = { create: 'Add test case', edit: 'Edit test case', view: 'View test case' } as const;
export const MATERIAL_CHANGE_WARNING = 'Saving changes the request/assertions: approval will be reset to Review required.';

const issueGroups: { title: string; match: (i: TestCaseIssue) => boolean }[] = [
  { title: 'Must fix before saving', match: (i) => i.severity === 'error' || i.severity === 'unsafe' },
  { title: 'Intentional invalid input (allowed)', match: (i) => i.severity === 'intentional-invalid' },
  { title: 'Prerequisites missing — saved as draft, cannot run', match: (i) => i.severity === 'prerequisite' },
];

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section className="form-section" aria-labelledby={`case-form-${id}`}>
      <h3 id={`case-form-${id}`}>{title}</h3>
      {children}
    </section>
  );
}

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  return message === undefined ? null : (
    <p className="error" id={id}>
      {message}
    </p>
  );
}

export function TestCaseForm(props: TestCaseFormProps) {
  const { form, collection, profiles, authStatus, onChange } = props;
  const { values, fieldErrors, mode } = form;
  const readOnly = mode === 'view';
  const [confirm, setConfirm] = useState<'discard' | 'reset' | undefined>(undefined);
  const operation = collection.operations.find((o) => o.id === values.operationId);
  const dirty = isDirty(form);
  const conflict = form.error?.code === 'REVISION_CONFLICT';
  const material = mode === 'edit' && form.reviewStatus === 'approved' && isMaterialChange(toChanges(form.initial, values, collection.id, operation));
  // The server names a refused header by name (`request.headers.Authorization`); the client check names it by row index.
  const headerKeyOf = (i: number): string | undefined => {
    const name = values.headers[i]?.name.trim().toLowerCase() ?? '';
    return Object.keys(fieldErrors).find((k) => k === `request.headers.${i}` || (name !== '' && k.toLowerCase() === `request.headers.${name}`));
  };
  const headerKeys = new Set(values.headers.map((_, i) => headerKeyOf(i)));
  const shownInline = (k: string): boolean =>
    ['name', 'request.body', 'request.credentialRef', 'assertions', 'request.headers'].includes(k) ||
    /^assertions\.\d+(\.|$)/.test(k) ||
    headerKeys.has(k) ||
    Object.keys(values.pathParams).some((n) => k === `request.pathParams.${n}`) ||
    Object.keys(values.queryParams).some((n) => k === `request.queryParams.${n}`);
  const hasBody = operation?.requestSchema !== undefined && Object.keys(operation.requestSchema.content).some((t) => /json/i.test(t));
  const approveBlock =
    values.assertions.length === 0 ? 'Add at least one assertion first' : form.storedValid === false ? 'The stored case does not validate' : dirty ? 'Save your changes first' : undefined;
  const err = (key: string): string | undefined => fieldErrors[key];
  const describe = (key: string): string | undefined => (err(key) === undefined ? undefined : `err-${key}`);
  const setRecord = (location: 'pathParams' | 'queryParams', name: string, value: string): void => onChange({ [location]: { ...values[location], [name]: value } } as Partial<CaseFormValues>);
  const paramRows = (location: 'pathParams' | 'queryParams'): React.ReactNode =>
    Object.entries(values[location]).map(([name, value]) => {
      const def = operation?.parameters.find((p) => p.name === name && p.in === (location === 'pathParams' ? 'path' : 'query'));
      const key = `request.${location}.${name}`;
      const schema = def?.schema as { enum?: unknown[]; default?: unknown } | undefined;
      return (
        <div className="field" key={key}>
          <label htmlFor={`f-${key}`}>
            {name}
            {def?.required === true && <span className="required"> required</span>}
          </label>
          <input id={`f-${key}`} type="text" value={value} readOnly={readOnly} aria-describedby={describe(key)} onChange={(e) => setRecord(location, name, e.target.value)} />
          {schema?.enum !== undefined && <span className="hint">{`Enum: ${schema.enum.join(' | ')}`}</span>}
          {schema?.default !== undefined && <span className="hint">{`Default: ${String(schema.default)}`}</span>}
          <FieldError id={`err-${key}`} message={err(key)} />
        </div>
      );
    });
  const setPrecondition = (i: number, patch: Partial<Precondition>): void => onChange({ preconditions: values.preconditions.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const profileOf = profiles.find((p) => p.id === values.credentialRef);
  const cancel = (): void => (dirty && !readOnly ? setConfirm('discard') : props.onCancel());

  const footer = (
    <>
      {material && <p className="notice">{MATERIAL_CHANGE_WARNING}</p>}
      {!readOnly && (
        <>
          <button type="button" className="secondary" disabled={form.saving} onClick={props.onValidate}>Check</button>
          <button type="button" disabled={form.saving} onClick={props.onSave}>Save</button>
        </>
      )}
      <button type="button" className="secondary" onClick={cancel}>{readOnly ? 'Close' : 'Cancel'}</button>
      {mode === 'edit' && (
        <>
          <button type="button" disabled={approveBlock !== undefined || form.saving || form.reviewStatus === 'approved'} title={approveBlock} onClick={props.onApprove}>Approve</button>
          <button type="button" className="secondary" onClick={props.onDuplicate}>Duplicate</button>
          <button type="button" className="danger" onClick={props.onDelete}>Delete</button>
          {form.hasGeneratedBaseline === true && <button type="button" className="secondary" onClick={() => setConfirm('reset')}>Reset to generated version</button>}
        </>
      )}
    </>
  );

  return (
    <>
      <Dialog open title={TITLE[mode]} variant="drawer" onClose={cancel} footer={footer}>
        <div className="case-form">
          {conflict && (
            <div className="error" role="alert">
              <p>This case changed on the server. Reload it to continue; your input is kept until you close the form.</p>
              <button type="button" onClick={props.onReload}>Reload</button>
            </div>
          )}
          {form.error !== undefined && !conflict && (
            <p className="error" role="alert">
              {`${form.error.code}: ${form.error.message}`}
            </p>
          )}
          <Section id="general" title="General">
            <div className="field">
              <label htmlFor="f-name">Name</label>
              <input id="f-name" type="text" value={values.name} readOnly={readOnly} aria-describedby={describe('name')} onChange={(e) => onChange({ name: e.target.value })} />
              <FieldError id="err-name" message={err('name')} />
            </div>
            <div className="field">
              <label htmlFor="f-description">Description</label>
              <textarea id="f-description" value={values.description} readOnly={readOnly} onChange={(e) => onChange({ description: e.target.value })} />
            </div>
            <p className="muted">{`Collection: ${collection.title}`}</p>
            <div className="field">
              <label htmlFor="f-operation">Operation</label>
              <select id="f-operation" value={values.operationId} disabled={mode !== 'create'} onChange={(e) => onChange({ operationId: e.target.value })}>
                {collection.operations.map((o) => (
                  <option key={o.id} value={o.id}>{`${o.method} ${o.path}`}</option>
                ))}
                {operation === undefined && <option value={values.operationId}>{values.operationId}</option>}
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-category">Category</label>
              <select id="f-category" value={values.category} disabled={readOnly} onChange={(e) => onChange({ category: e.target.value as TestCategory })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-notes">Notes</label>
              <textarea id="f-notes" value={values.notes} readOnly={readOnly} onChange={(e) => onChange({ notes: e.target.value })} />
            </div>
          </Section>
          <Section id="params" title="Request params">
            <p className="hint">use {'{{name}}'} for a value you will supply later (saves as draft)</p>
            {Object.keys(values.pathParams).length + Object.keys(values.queryParams).length === 0 && <p className="muted">This operation has no path or query parameters.</p>}
            {paramRows('pathParams')}
            {paramRows('queryParams')}
          </Section>
          <Section id="headers" title="Headers">
            {values.headers.map((h, i) => (
              <div className="field" key={i}>
                <input type="text" aria-label={`Header ${i + 1} name`} value={h.name} readOnly={readOnly} onChange={(e) => onChange({ headers: values.headers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <input type="text" aria-label={`Header ${i + 1} value`} value={h.value} readOnly={readOnly} aria-describedby={headerKeyOf(i) === undefined ? undefined : `err-request.headers.${i}`} onChange={(e) => onChange({ headers: values.headers.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
                {!readOnly && <button type="button" aria-label={`Remove header ${i + 1}`} onClick={() => onChange({ headers: values.headers.filter((_, j) => j !== i) })}>Remove</button>}
                <FieldError id={`err-request.headers.${i}`} message={err(headerKeyOf(i) ?? '')} />
              </div>
            ))}
            <FieldError id="err-request.headers" message={err('request.headers')} />
            {!readOnly && <button type="button" onClick={() => onChange({ headers: [...values.headers, { name: '', value: '' }] })}>Add header</button>}
          </Section>
          <Section id="auth" title="Authentication">
            <p className="muted">No secret is stored in a test case.</p>
            <div role="radiogroup" aria-label="Authentication intent">
              {INTENTS.map((o) => (
                <label key={o.value}>
                  <input type="radio" name="authIntent" value={o.value} checked={values.authIntent === o.value} disabled={readOnly} onChange={() => onChange({ authIntent: o.value, ...(o.value === 'configured' ? {} : { credentialRef: '' }) })} />
                  {o.label}
                </label>
              ))}
            </div>
            <div className="field">
              <label htmlFor="f-credential">Credential profile</label>
              <select id="f-credential" value={values.credentialRef} disabled={readOnly || values.authIntent !== 'configured'} aria-describedby={describe('request.credentialRef')} onChange={(e) => onChange({ credentialRef: e.target.value })}>
                <option value="">None selected</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>{p.id}</option>
                ))}
              </select>
              <FieldError id="err-request.credentialRef" message={err('request.credentialRef')} />
            </div>
            {operation !== undefined && <p className="muted">{operation.requiresAuth ? (operation.authOptional ? 'Documented: authentication optional' : 'Documented: authentication required') : 'Documented: public operation'}</p>}
            {profileOf !== undefined && authStatus !== undefined && authStatus.profileId === profileOf.id && <StatusBadge tone={authStatus.state === 'authenticated' ? 'pass' : 'warn'}>{authStatus.state}</StatusBadge>}
          </Section>
          <Section id="body" title="Body">
            {hasBody ? (
              <div className="field">
                <label htmlFor="f-body">JSON body</label>
                <textarea id="f-body" value={values.body} readOnly={readOnly} spellCheck={false} aria-describedby={describe('request.body')} onChange={(e) => onChange({ body: e.target.value })} />
                <FieldError id="err-request.body" message={err('request.body')} />
              </div>
            ) : (
              <p className="muted">This operation declares no JSON body.</p>
            )}
          </Section>
          <Section id="assertions" title="Assertions">
            <AssertionEditor rows={values.assertions} operation={operation} errors={fieldErrors} readOnly={readOnly} onChange={(assertions) => onChange({ assertions })} />
            <FieldError id="err-assertions" message={err('assertions')} />
          </Section>
          <Section id="review" title="Review & prerequisites">
            <dl className="muted">
              <dt>Review status</dt>
              <dd>{form.reviewStatus ?? 'review-required once saved'}</dd>
              {form.revision !== undefined && (
                <>
                  <dt>Revision</dt>
                  <dd>{form.revision}</dd>
                </>
              )}
              {form.origin !== undefined && (
                <>
                  <dt>Origin</dt>
                  <dd>{form.origin}</dd>
                </>
              )}
            </dl>
            {values.preconditions.map((p, i) => (
              <div className="field" key={p.id}>
                <span>{p.kind}</span>
                <input type="text" aria-label={`Prerequisite ${i + 1} description`} value={p.description} readOnly={readOnly} onChange={(e) => setPrecondition(i, { description: e.target.value })} />
                <label>
                  <input type="checkbox" checked={p.satisfied} disabled={readOnly} onChange={(e) => setPrecondition(i, { satisfied: e.target.checked })} />
                  Satisfied
                </label>
                <input type="text" aria-label={`Prerequisite ${i + 1} cleanup`} placeholder="Cleanup" value={p.cleanup ?? ''} readOnly={readOnly} onChange={(e) => setPrecondition(i, { cleanup: e.target.value })} />
              </div>
            ))}
            {issueGroups.map((g) => {
              const items = form.issues.filter(g.match);
              return items.length === 0 ? null : (
                <div key={g.title}>
                  <h4>{g.title}</h4>
                  <ul>
                    {items.map((i, n) => (
                      <li key={n}>{`${i.path === '' ? '' : `${i.path}: `}${i.message}`}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {Object.entries(fieldErrors).filter(([k]) => !shownInline(k)).length > 0 && (
              <ul className="error" aria-label="Other errors">
                {Object.entries(fieldErrors).filter(([k]) => !shownInline(k)).map(([k, m]) => (
                  <li key={k}>{`${k}: ${m}`}</li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirm === 'discard'}
        title="Discard unsaved changes?"
        body="Your edits to this test case will be lost."
        confirmLabel="Discard changes"
        tone="default"
        onConfirm={() => {
          setConfirm(undefined);
          props.onCancel();
        }}
        onCancel={() => setConfirm(undefined)}
      />
      <ConfirmDialog
        open={confirm === 'reset'}
        title="Reset to generated version?"
        body="The request, assertions and prerequisites return to what the generator produced. Approval is reset to Review required."
        confirmLabel="Reset to generated version"
        tone="default"
        onConfirm={() => {
          setConfirm(undefined);
          props.onReset();
        }}
        onCancel={() => setConfirm(undefined)}
      />
    </>
  );
}
