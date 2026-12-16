import type { ApiCollection } from '@studio/contracts';
import { Card } from './ui/Card.js';

const SOURCE = { file: 'Uploaded file', 'spec-url': 'OpenAPI URL', 'swagger-ui-url': 'Swagger UI URL' } as const;
const DATA_CLASS = { live: 'LIVE', synthetic: 'SYNTHETIC', 'local-file': 'LOCAL FILE' } as const;

export function CollectionSummaryCard({ collection }: { collection: ApiCollection }) {
  const { provenance } = collection;
  return (
    <Card title={`${collection.title} · v${collection.version}`} icon="collections">
      <p>
        <span className={provenance.dataClass === 'live' ? 'marker live' : 'marker synthetic'}>{DATA_CLASS[provenance.dataClass]}</span>
      </p>
      <p>{`${collection.operations.length} operations · OpenAPI ${collection.openapiVersion} · Source: ${SOURCE[provenance.kind]}`}</p>
    </Card>
  );
}
