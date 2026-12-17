import type { ApiCollection, CollectionSummary, HttpMethod, OperationAuthCheck } from '@studio/contracts';
import { triState } from '../state/selection.js';
import { groupOperations } from '../state/studio-state.js';
import { OperationAuthBadges } from './OperationAuthBadges.js';
import { MethodBadge } from './ui/MethodBadge.js';
import { TriStateCheckbox } from './ui/TriStateCheckbox.js';

export interface CollectionExplorerProps {
  collections?: readonly CollectionSummary[];
  onOpen?: (collectionId: string) => void;
  collection?: ApiCollection;
  selectedOperationId?: string;
  filter: string;
  onFilterChange: (filter: string) => void;
  onSelect: (operationId: string) => void;
  selectedOperationIds?: readonly string[];
  methodFilter?: readonly HttpMethod[];
  pruned?: number;
  operationAuth?: ReadonlyMap<string, OperationAuthCheck>;
  onToggleOperations?: (ids: string[], selected: boolean) => void;
  onClearOperations?: () => void;
  onToggleMethod?: (method: HttpMethod) => void;
}

function authProp(map: ReadonlyMap<string, OperationAuthCheck> | undefined, id: string): { check?: OperationAuthCheck } {
  const check = map?.get(id);
  return check === undefined ? {} : { check };
}

export function CollectionExplorer(props: CollectionExplorerProps) {
  const { collection } = props;
  const methodFilter = props.methodFilter ?? [];
  const pruned = props.pruned ?? 0;
  const checked = new Set(props.selectedOperationIds ?? []);
  const toggle = (ids: string[], selected: boolean): void => props.onToggleOperations?.(ids, selected);
  const allOps = collection?.operations ?? [];
  const methods = [...new Set(allOps.map((o) => o.method))];
  const matching = collection === undefined ? [] : groupOperations(collection, props.filter);
  const groups = matching
    .map((g) => ({ ...g, operations: g.operations.filter((o) => methodFilter.length === 0 || methodFilter.includes(o.method)) }))
    .filter((g) => g.operations.length > 0);
  const visibleIds = groups.flatMap((g) => g.operations.map((o) => o.id));
  const filtered = props.filter.trim() !== '' || methodFilter.length > 0;
  // A group's checkbox covers the whole group, not only the operations the filter leaves visible.
  const wholeGroups = collection === undefined ? [] : groupOperations(collection, '');
  const groupIds = (tag: string): string[] => wholeGroups.find((g) => g.tag === tag)?.operations.map((o) => o.id) ?? [];
  const allIds = allOps.map((o) => o.id);
  const selectedCount = allIds.filter((id) => checked.has(id)).length;
  return (
    <section className="explorer">
      <h2>Collections</h2>
      {(props.collections ?? []).length > 0 && (
        <ul className="collection-list">
          {(props.collections ?? []).map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className={c.id === collection?.id ? 'collection selected' : 'collection'}
                aria-pressed={c.id === collection?.id}
                title={c.title}
                onClick={() => props.onOpen?.(c.id)}
              >
                <span className="collection-title">{c.title}</span>
                <span className="collection-meta muted">{`v${c.version} · ${c.operationCount} operations · ${c.provenance.dataClass}`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {collection === undefined ? (
        <p>No collection imported yet.</p>
      ) : (
        <>
          {props.collections === undefined && (
            <p className="collection-name">
              {collection.title} <span className="muted">v{collection.version}</span>
            </p>
          )}
          <input
            type="search"
            className="search"
            aria-label="Filter operations"
            placeholder="Filter operations"
            value={props.filter}
            onChange={(e) => props.onFilterChange(e.target.value)}
          />
          {methods.length > 0 && (
            <div className="method-chips" role="group" aria-label="Filter by method">
              {methods.map((m) => (
                <button key={m} type="button" className="chip" aria-pressed={methodFilter.includes(m)} onClick={() => props.onToggleMethod?.(m)}>
                  {m}
                </button>
              ))}
            </div>
          )}
          <div className="bulk-bar">
            <label>
              <TriStateCheckbox state={triState(checked, allIds)} label="Select all operations" onChange={(next) => toggle(allIds, next === 'all')} />
              <span>Select all operations</span>
            </label>
            <button type="button" onClick={() => props.onClearOperations?.()} disabled={selectedCount === 0}>
              Deselect all
            </button>
            {filtered && (
              <button type="button" onClick={() => toggle(visibleIds, true)} disabled={visibleIds.length === 0}>
                {`Select visible (${visibleIds.length})`}
              </button>
            )}
            <span className="muted">{`${selectedCount} of ${allIds.length} operations selected`}</span>
          </div>
          {pruned > 0 && <p className="muted">{`Removed ${pruned} ${pruned === 1 ? 'operation' : 'operations'} that no longer exist`}</p>}
          {groups.length === 0 && <p className="muted">No operations match the filter.</p>}
          {groups.map((group) => (
            <details key={group.tag} className="tag-group" open>
              <summary>{`${group.tag} (${group.operations.length})`}</summary>
              <TriStateCheckbox
                state={triState(checked, groupIds(group.tag))}
                label={`Select all in ${group.tag}`}
                onChange={(next) => toggle(groupIds(group.tag), next === 'all')}
              />
              <ul>
                {group.operations.map((op) => (
                  <li key={op.id}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${op.method} ${op.path} for bulk actions`}
                      checked={checked.has(op.id)}
                      onChange={(e) => toggle([op.id], e.target.checked)}
                    />
                    <button
                      type="button"
                      className={op.id === props.selectedOperationId ? 'operation selected' : 'operation'}
                      aria-pressed={op.id === props.selectedOperationId}
                      onClick={() => props.onSelect(op.id)}
                    >
                      <MethodBadge method={op.method} /> <span className="path">{op.path}</span>
                      {op.id === props.selectedOperationId && <span className="active-marker">Active</span>}
                    </button>
                    <OperationAuthBadges operation={op} compact {...authProp(props.operationAuth, op.id)} />
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </>
      )}
    </section>
  );
}
