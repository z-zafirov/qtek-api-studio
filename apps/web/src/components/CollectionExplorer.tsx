import type { ApiCollection, CollectionSummary } from '@studio/contracts';
import { groupOperations } from '../state/studio-state.js';
import { MethodBadge } from './ui/MethodBadge.js';

export interface CollectionExplorerProps {
  collections?: readonly CollectionSummary[];
  onOpen?: (collectionId: string) => void;
  collection?: ApiCollection;
  selectedOperationId?: string;
  filter: string;
  onFilterChange: (filter: string) => void;
  onSelect: (operationId: string) => void;
}

export function CollectionExplorer(props: CollectionExplorerProps) {
  const { collection } = props;
  const groups = collection === undefined ? [] : groupOperations(collection, props.filter);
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
          {groups.length === 0 && <p className="muted">No operations match the filter.</p>}
          {groups.map((group) => (
            <details key={group.tag} className="tag-group" open>
              <summary>{`${group.tag} (${group.operations.length})`}</summary>
              <ul>
                {group.operations.map((op) => (
                  <li key={op.id}>
                    <button
                      type="button"
                      className={op.id === props.selectedOperationId ? 'operation selected' : 'operation'}
                      aria-pressed={op.id === props.selectedOperationId}
                      onClick={() => props.onSelect(op.id)}
                    >
                      <MethodBadge method={op.method} /> <span className="path">{op.path}</span>
                    </button>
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
