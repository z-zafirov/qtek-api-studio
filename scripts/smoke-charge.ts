/** Live read-only smoke test against the QACraft Charge demo API. Not part of `npm test`. */
import { ExecutionResultSchema, ImportResponseSchema } from '@studio/contracts';
import { createApp } from '../apps/server/src/app.js';
import { loadServerConfig } from '../apps/server/src/config/env.js';
import { startTestServer } from '../apps/server/src/test-utils/start-test-server.js';

const config = loadServerConfig({ ...process.env, CHARGE_DEMO_ENABLED: 'true', PORT: '3001' });
const server = await startTestServer(createApp({ config }));
let failed = false;

async function post(path: string, body: unknown): Promise<unknown> {
  const res = await fetch(`${server.baseUrl}/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json: unknown = await res.json();
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status} ${JSON.stringify(json)}`);
  return json;
}

try {
  const imported = ImportResponseSchema.parse(await post('/openapi/import', { source: 'swagger-ui-url', url: 'https://charge-api.qacraft.org/docs' }));
  const { collection } = imported;
  console.log(`import: ${collection.title} v${collection.version}, ${collection.operations.length} operations (${collection.provenance.dataClass}) from ${collection.provenance.specUrl ?? '?'}`);
  for (const [operationId, queryParams] of [
    ['list_stations_api_stations_get', { page_size: '5' }],
    ['health_health_get', {}],
  ] as const) {
    const result = ExecutionResultSchema.parse(
      await post('/requests/execute', { collectionId: collection.id, operationId, environmentId: 'charge-demo', pathParams: {}, queryParams, headers: {} }),
    );
    if (result.outcome === 'response') console.log(`${operationId}: HTTP ${result.statusCode} in ${Math.round(result.durationMs)} ms`);
    else {
      failed = true;
      console.log(`${operationId}: ${result.error.code} ${result.error.message}`);
    }
  }
} catch (err) {
  failed = true;
  console.error(`smoke:charge failed: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  await server.close();
}
process.exit(failed ? 1 : 0);
