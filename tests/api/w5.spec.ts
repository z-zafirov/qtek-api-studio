import { AiContextPreviewResponseSchema, AiStatusResponseSchema, ErrorEnvelopeSchema, ImportResponseSchema } from '@studio/contracts';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The studio runs with AI_MODE=disabled (playwright.config.ts): the real process answers with the structured disabled shapes.
const fixture = readFileSync(new URL('../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');

test('AI is disabled: status says so, assist is a structured 503, the preview still shows what would be sent', async ({ request }) => {
  const status = AiStatusResponseSchema.parse(await (await request.get('/api/ai/status')).json());
  expect(status).toMatchObject({ mode: 'disabled', label: 'DISABLED', available: false, provider: null });

  const imported = ImportResponseSchema.parse(
    await (await request.post('/api/openapi/import', { data: { source: 'file', filename: 'fallback.json', content: fixture } })).json(),
  );
  const operationId = imported.collection.operations.find((o) => o.originalOperationId === 'listStations')?.id;
  const body = { action: 'coverage-suggestions', collectionId: imported.collection.id, operationId, environmentId: 'charge-fallback' };

  const assist = await request.post('/api/ai/assist', { data: body });
  expect(assist.status()).toBe(503);
  expect(ErrorEnvelopeSchema.parse(await assist.json()).error.code).toBe('AI_DISABLED');

  const preview = await request.post('/api/ai/context', { data: body });
  expect(preview.status()).toBe(200);
  const context = AiContextPreviewResponseSchema.parse(await preview.json());
  expect(context).toMatchObject({ mode: 'disabled', label: 'DISABLED', context: { kind: 'coverage-suggestions' } });
});
