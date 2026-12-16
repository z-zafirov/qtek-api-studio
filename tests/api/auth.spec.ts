import {
  AuthProfileStatusSchema,
  ErrorEnvelopeSchema,
  ExecutionResultSchema,
  ImportResponseSchema,
  type ExecuteRequest,
} from '@studio/contracts';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { readFileSync } from 'node:fs';

// FALLBACK only: the studio authenticates against the synthetic fixture server on 127.0.0.1:4010 (second webServer).
const spec = readFileSync(new URL('../../fixtures/fallback/auth-crud.openapi.json', import.meta.url), 'utf8');
const bodies: string[] = [];

async function importCollection(request: APIRequestContext): Promise<{ collectionId: string; opId: (name: string) => string }> {
  const res = await request.post('/api/openapi/import', { data: { source: 'file', filename: 'auth-crud.json', content: spec } });
  const imported = ImportResponseSchema.parse(await res.json());
  const opId = (name: string): string => {
    const found = imported.collection.operations.find((o) => o.originalOperationId === name)?.id;
    if (found === undefined) throw new Error(`operation ${name} missing`);
    return found;
  };
  return { collectionId: imported.collection.id, opId };
}

async function execute(request: APIRequestContext, data: Partial<ExecuteRequest> & Pick<ExecuteRequest, 'collectionId' | 'operationId'>) {
  const res = await request.post('/api/requests/execute', {
    data: { environmentId: 'charge-fallback', pathParams: {}, queryParams: {}, headers: {}, ...data },
  });
  bodies.push(await res.text());
  return res;
}

test('import fallback auth-crud spec, authenticate fallback-token, run CRUD with confirmation', async ({ request }) => {
  const { collectionId, opId } = await importCollection(request);
  const auth = await request.post('/api/auth/authenticate', { data: { profileId: 'fallback-token', collectionId } });
  bodies.push(await auth.text());
  expect(auth.status()).toBe(200);
  const status = AuthProfileStatusSchema.parse(JSON.parse(bodies.at(-1) ?? '{}'));
  expect(status).toMatchObject({ state: 'authenticated', tokenAvailable: true });

  const common = { collectionId, credentialRef: 'fallback-token', confirmStateChange: true };
  const created = ExecutionResultSchema.parse(
    await (await execute(request, { ...common, operationId: opId('createTestResource'), body: { name: 'e2e' } })).json(),
  );
  expect(created).toMatchObject({ outcome: 'response', statusCode: 201 });
  const id = (created.outcome === 'response' && created.body.kind === 'json' ? (created.body.value as { id: string }).id : '');
  expect(id).toMatch(/^qtek-test-/);

  const step = async (name: string, extra: Partial<ExecuteRequest>, statusCode: number): Promise<void> => {
    const result = ExecutionResultSchema.parse(
      await (await execute(request, { ...common, operationId: opId(name), pathParams: { resourceId: id }, ...extra })).json(),
    );
    expect(result).toMatchObject({ outcome: 'response', statusCode });
  };
  await step('getTestResource', {}, 200);
  await step('replaceTestResource', { body: { name: 'put' } }, 200);
  await step('updateTestResource', { body: { name: 'patch' } }, 200);
  await step('deleteTestResource', {}, 204);
  await step('getTestResource', {}, 404);
});

test('write without rule/confirmation is refused', async ({ request }) => {
  const { collectionId, opId } = await importCollection(request);
  await request.post('/api/auth/authenticate', { data: { profileId: 'fallback-token', collectionId } });

  const noConfirm = await execute(request, { collectionId, operationId: opId('createTestResource'), credentialRef: 'fallback-token', body: { name: 'x' } });
  expect(noConfirm.status()).toBe(428);
  expect(ErrorEnvelopeSchema.parse(await noConfirm.json()).error).toMatchObject({ code: 'CONFIRMATION_REQUIRED', reason: 'confirmation-required' });

  const noRule = await execute(request, { collectionId, operationId: opId('createTestResource'), confirmStateChange: true, body: { name: 'x' } });
  expect(noRule.status()).toBe(403);
  expect(ErrorEnvelopeSchema.parse(await noRule.json()).error.code).toBe('AUTHORIZATION_DENIED');

  const notOwned = await execute(request, {
    collectionId,
    operationId: opId('deleteTestResource'),
    credentialRef: 'fallback-token',
    confirmStateChange: true,
    pathParams: { resourceId: 'production-1' },
  });
  expect(notOwned.status()).toBe(403);
  expect(ErrorEnvelopeSchema.parse(await notOwned.json()).error.reason).toBe('resource-not-test-owned');
});

test('no token in any response body', async ({ request }) => {
  const { collectionId, opId } = await importCollection(request);
  await request.post('/api/auth/authenticate', { data: { profileId: 'fallback-token', collectionId } });
  await execute(request, { collectionId, operationId: opId('listTestResources'), credentialRef: 'fallback-token' });
  for (const path of ['/api/auth/profiles', '/api/auth/status', '/api/security/credentials']) bodies.push(await (await request.get(path)).text());
  bodies.push(await (await request.get(`/api/auth/operations?collectionId=${collectionId}&environmentId=charge-fallback&credentialRef=fallback-token`)).text());

  const text = bodies.join('\n');
  expect(text).not.toMatch(/access_token/);
  expect(text).not.toMatch(/Bearer\s+[0-9a-f]{16,}/i);
  expect(text).not.toContain(process.env['FALLBACK_AUTH_PASSWORD'] ?? 'no-password-in-test-process');
});
