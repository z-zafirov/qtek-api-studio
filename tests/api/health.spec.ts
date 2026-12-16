import { ErrorEnvelopeSchema, HealthResponseSchema } from '@studio/contracts';
import { expect, test } from '@playwright/test';

test('GET /api/health returns a valid health body', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
  expect(HealthResponseSchema.safeParse(await res.json()).success).toBe(true);
});

test('GET /api/nope returns a NOT_FOUND envelope', async ({ request }) => {
  const res = await request.get('/api/nope');
  expect(res.status()).toBe(404);
  expect(ErrorEnvelopeSchema.safeParse(await res.json()).success).toBe(true);
});
