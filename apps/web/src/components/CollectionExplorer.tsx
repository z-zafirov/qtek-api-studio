import type { ApiCollection, CollectionSummary } from '@studio/contracts';
import { groupOperations } from '../state/studio-state.js';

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
  return (
    <section className="panel explorer">
      <h2>Collections</h2>
      {(props.collections ?? []).length > 0 && (
        <ul className="collection-list">
          {(props.collections ?? []).map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className={c.id === collection?.id ? 'collection selected' : 'collection'}
                aria-pressed={c.id === collection?.id}
                onClick={() => props.onOpen?.(c.id)}
              >
                {c.title} <span className="muted">v{c.version} · {c.operationCount} operations · {c.provenance.dataClass}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {collection === undefined ? (
        <p>No collection imported yet.</p>
      ) : (
        <>
          <p className="collection-name">
            {collection.title} <span className="muted">v{collection.version}</span>
          </p>
          <input
            type="search"
            aria-label="Filter operations"
            placeholder="Filter by path, summary or id"
            value={props.filter}
            onChange={(e) => props.onFilterChange(e.target.value)}
          />
          {groupOperations(collection, props.filter).map((group) => (
            <div key={group.tag} className="tag-group">
              <h3>{group.tag}</h3>
              <ul>
                {group.operations.map((op) => (
                  <li key={op.id}>
                    <button
                      type="button"
                      className={op.id === props.selectedOperationId ? 'operation selected' : 'operation'}
                      aria-pressed={op.id === props.selectedOperationId}
                      onClick={() => props.onSelect(op.id)}
                    >
                      <span className={`method-badge ${op.method.toLowerCase()}`}>{op.method}</span> <span className="path">{op.path}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
