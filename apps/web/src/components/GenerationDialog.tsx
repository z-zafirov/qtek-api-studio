import { MAX_CASES_PER_GENERATION, MAX_OPERATIONS_PER_GENERATION, type ApiCollection, type TestCategory } from '@studio/contracts';
import { useState } from 'react';
import { CATEGORY_LABEL } from '../state/studio-state.js';
import { GENERATION_CATEGORIES, scopeOperationCount, type GenerationForm, type GenerationState } from '../state/suite-state.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { Dialog } from './ui/Dialog.js';

export const CATEGORY_DESCRIPTION: Record<TestCategory, string> = {
  positive: 'Valid input from documented examples.',
  negative: 'One documented constraint broken.',
  boundary: 'Values at documented limits.',
  pairwise: 'Pairs of documented factor values.',
};

export interface GenerationDialogViewProps {
  open: boolean;
  collection: ApiCollection;
  environmentLabel: string;
  /** Operations selected in the Explorer; the dialog's own `remaining` override takes their place when set. */
  selectedCount: number;
  remaining?: readonly string[];
  form: GenerationForm;
  run: GenerationState['run'];
  /** The replace-mode confirmation is showing. */
  confirming: boolean;
  onChange: (patch: Partial<GenerationForm>) => void;
  onGenerate: () => void;
  onConfirm: () => void;
  onCancelConfirm: () => void;
  onClose: () => void;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export function GenerationDialogView(props: GenerationDialogViewProps) {
  const { collection, form, run, remaining } = props;
  const selectedCount = remaining?.length ?? props.selectedCount;
  const loading = run.kind === 'loading';
  const tags = [...new Set(collection.operations.flatMap((o) => o.tags))].sort();
  const inScope = scopeOperationCount(form, collection, props.selectedCount, remaining);
  const cannotGenerate = loading || form.categories.length === 0 || (form.scope === 'selected' && selectedCount === 0) || (form.scope === 'tag' && form.tag === '');
  const toggleCategory = (category: TestCategory): void =>
    props.onChange({ categories: GENERATION_CATEGORIES.filter((c) => (c === category ? !form.categories.includes(c) : form.categories.includes(c))) });
  return (
    <>
      <Dialog
        open={props.open}
        title="Generate Test Cases"
        variant="modal"
        onClose={props.onClose}
        footer={
          <>
            <button type="button" className="secondary" onClick={props.onClose}>Cancel</button>
            <button type="button" disabled={cannotGenerate} onClick={props.onGenerate}>Generate</button>
          </>
        }
      >
        {props.open && (
          <div className="generation-dialog">
            <dl className="facts">
              <div><dt>Collection</dt><dd>{`${collection.title} v${collection.version}`}</dd></div>
              <div><dt>Environment</dt><dd>{props.environmentLabel}</dd></div>
            </dl>
            <fieldset>
              <legend>Scope</legend>
              <label>
                <input type="radio" name="gen-scope" value="selected" checked={form.scope === 'selected'} disabled={selectedCount === 0} onChange={() => props.onChange({ scope: 'selected' })} />
                {` Selected operations (${selectedCount})`}
              </label>
              <label>
                <input type="radio" name="gen-scope" value="tag" checked={form.scope === 'tag'} disabled={tags.length === 0} onChange={() => props.onChange({ scope: 'tag', tag: form.tag === '' ? (tags[0] ?? '') : form.tag })} />
                {' Tag '}
                <select aria-label="Tag" value={form.tag} disabled={form.scope !== 'tag'} onChange={(e) => props.onChange({ tag: e.target.value })}>
                  {tags.map((t) => (
                    <option key={t} value={t}>{`${t} (${collection.operations.filter((o) => o.tags.includes(t)).length})`}</option>
                  ))}
                </select>
              </label>
              <label>
                <input type="radio" name="gen-scope" value="collection" checked={form.scope === 'collection'} onChange={() => props.onChange({ scope: 'collection' })} />
                {` Whole collection (${plural(collection.operations.length, 'operation')})`}
              </label>
            </fieldset>
            <fieldset>
              <legend>Categories</legend>
              {GENERATION_CATEGORIES.map((c) => (
                <label key={c}>
                  <input type="checkbox" checked={form.categories.includes(c)} onChange={() => toggleCategory(c)} />
                  {` ${CATEGORY_LABEL[c]}`} <span className="muted">{CATEGORY_DESCRIPTION[c]}</span>
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>Limits</legend>
              <label>
                {'Max operations '}
                <input type="number" min={1} max={MAX_OPERATIONS_PER_GENERATION} value={form.maxOperations} onChange={(e) => props.onChange({ maxOperations: e.target.valueAsNumber })} />
              </label>
              <label>
                {'Max cases '}
                <input type="number" min={1} max={MAX_CASES_PER_GENERATION} value={form.maxCases} onChange={(e) => props.onChange({ maxCases: e.target.valueAsNumber })} />
              </label>
              <p className="muted">{`server maximum ${MAX_OPERATIONS_PER_GENERATION} operations / ${MAX_CASES_PER_GENERATION} cases per request`}</p>
              {inScope > form.maxOperations && <p className="notice">{`${plural(inScope, 'operation')} in scope; at most ${form.maxOperations} are processed in this request`}</p>}
            </fieldset>
            <fieldset>
              <legend>Merge mode</legend>
              <label>
                <input type="radio" name="gen-merge" value="merge" checked={form.mergeMode === 'merge'} onChange={() => props.onChange({ mergeMode: 'merge' })} />
                {' Merge (keep manual and edited cases)'}
              </label>
              <label>
                <input type="radio" name="gen-merge" value="replace-generated" checked={form.mergeMode === 'replace-generated'} onChange={() => props.onChange({ mergeMode: 'replace-generated' })} />
                {' Replace generated cases'}
              </label>
            </fieldset>
            <p className="notice">Generation never calls the API. Generating is allowed even when execution is blocked.</p>
            {loading && <p className="spinner" role="status">{`Generating test cases for ${plural(run.operations, 'operation')}…`}</p>}
            {run.kind === 'error' && (
              <div className="error" role="alert">
                <strong>{run.error.code}</strong>: {run.error.message}
              </div>
            )}
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        open={props.open && props.confirming}
        title="Replace generated cases?"
        body="Edited generated cases in scope will be overwritten by fresh generator output and need review again. Manual cases are never touched."
        confirmLabel="Replace generated cases"
        tone="danger"
        onConfirm={props.onConfirm}
        onCancel={props.onCancelConfirm}
      />
    </>
  );
}

export type GenerationDialogProps = Omit<GenerationDialogViewProps, 'confirming' | 'onConfirm' | 'onCancelConfirm' | 'onGenerate'> & { onGenerate: () => void };

/** Replace mode asks before the request goes out; merge mode generates straight away. */
export function GenerationDialog(props: GenerationDialogProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <GenerationDialogView
      {...props}
      confirming={confirming}
      onGenerate={() => (props.form.mergeMode === 'replace-generated' ? setConfirming(true) : props.onGenerate())}
      onConfirm={() => {
        setConfirming(false);
        props.onGenerate();
      }}
      onCancelConfirm={() => setConfirming(false)}
    />
  );
}
