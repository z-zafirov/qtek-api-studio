/** Live read-only smoke test against the QACraft Charge demo API. Not part of `npm test`. */
import { ExecutionResultSchema, GenerateTestsResponseSchema, ImportResponseSchema, TestRunDetailSchema, type TestCase } from '@studio/contracts';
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

  // W3: run only positive cases that need no review (never negative or boundary) plus the labelled CH-07 demo.
  const selected: TestCase[] = [];
  for (const operationId of ['list_stations_api_stations_get', 'health_health_get']) {
    const generated = GenerateTestsResponseSchema.parse(
      await post('/tests/generate', { collectionId: collection.id, operationId, environmentId: 'charge-demo', categories: ['positive'] }),
    );
    selected.push(...generated.cases.filter((c) => c.category === 'positive' && !c.requiresReview && c.assertions.length > 0));
  }
  if (selected.length === 0) console.log('run: no positive case without review and with assertions; run skipped (no invented expectations)');
  else {
    const run = TestRunDetailSchema.parse(
      await post('/tests/run', {
        collectionId: collection.id,
        environmentId: 'charge-demo',
        cases: selected.map((c) => ({ ...c, reviewed: false })),
        includeIntentionalFailure: true,
      }),
    );
    const prefix = 'LIVE charge-demo (W1-verified, not E2)';
    for (const r of run.results) console.log(`${prefix} run ${r.testCaseId} ${r.method} ${r.path}: ${r.verdict}${r.intentionalFailure ? ' (CH-07 demo)' : ''}${r.errorCode ? ` ${r.errorCode}` : ''}`);
    console.log(`${prefix} report: ${JSON.stringify(run.report)}`);
  }
} catch (err) {
  failed = true;
  console.error(`smoke:charge failed: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  await server.close();
}
process.exit(failed ? 1 : 0);
