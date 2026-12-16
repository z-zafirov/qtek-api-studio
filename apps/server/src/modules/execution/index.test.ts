import type { ApiCollection, ApiOperation, ExecuteRequest, TargetConfig } from '@studio/contracts';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import { createCollectionStore } from '../collections/store.js';
import type { CredentialStore } from '../security/credentials.js';
import { REDACTED } from '../security/redact.js';
import { OUTBOUND_HTTP_POLICY, createRequestExecutor, type CredentialResolver } from './index.js';

describe('execution policy', () => {
  it('has a frozen never-follow-redirects policy', () => {
    expect(Object.isFrozen(OUTBOUND_HTTP_POLICY)).toBe(true);
    expect(OUTBOUND_HTTP_POLICY.redirect).toBe('manual');
    expect(OUTBOUND_HTTP_POLICY.timeoutMs).toBeGreaterThan(0);
    expect(OUTBOUND_HTTP_POLICY.maxResponseBytes).toBeGreaterThan(0);
  });
});

const secret = ['tok', 'en-', 'abc', '123'].join('');
let server: Server;
let origin = '';
let requests: { url: string; headers: IncomingMessage['headers']; body: string }[] = [];
let handler: (req: IncomingMessage, res: ServerResponse) => void;
const jsonOk = (_req: IncomingMessage, res: ServerResponse): void => {
  res.setHeader('content-type', 'application/json');
  res.end('{"ok":true}');
};

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      requests.push({ url: req.url ?? '', headers: req.headers, body });
      handler(req, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => {
  requests = [];
  handler = jsonOk;
});

const op = (over: Partial<ApiOperation> & Pick<ApiOperation, 'id' | 'path'>): ApiOperation => ({
  method: 'GET',
  tags: [],
  deprecated: false,
  security: [],
  requiresAuth: false,
  parameters: [],
  responses: {},
  ...over,
});
const param = (name: string, location: 'path' | 'query' | 'header', over: { required?: boolean; supported?: boolean } = {}) => ({
  name,
  in: location,
  required: over.required ?? false,
  deprecated: false,
  serialization: { style: location === 'query' ? 'form' : 'simple', explode: false, supported: over.supported ?? true },
});
const collection: ApiCollection = {
  id: 'col_1',
  title: 'T',
  version: '1',
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass: 'local-file', importedAt: '2026-12-16T00:00:00.000Z' },
  declaredServers: [{ url: 'https://elsewhere.test' }],
  tags: [],
  securitySchemes: [{ name: 'Key', type: 'apiKey', in: 'header', paramName: 'X-Api-Key' }],
  operations: [
    op({ id: 'item', path: '/items/{id}', parameters: [param('id', 'path', { required: true })] }),
    op({ id: 'search', path: '/search', parameters: [param('q', 'query'), param('need', 'query', { required: true }), param('f', 'query', { supported: false })] }),
    op({ id: 'plain', path: '/plain' }),
    op({ id: 'secure', path: '/secure', requiresAuth: true, security: [{ schemes: [{ name: 'HTTPBearer', scopes: [] }] }] }),
    op({ id: 'create', method: 'POST', path: '/things', requestSchema: { required: false, content: { 'application/json': {} } } }),
    op({ id: 'nobody', path: '/nobody' }),
  ],
};

const mkStore = (): CredentialStore => ({ listRefs: () => [{ id: 'ref1', label: 'R' }], has: (r) => r === 'ref1' });
const mockTarget = (over: Partial<TargetConfig> = {}): TargetConfig => ({
  id: 'mock',
  label: 'Mock',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin,
  allowedMethods: ['GET', 'POST'],
  allowPrivateNetwork: true,
  ...over,
});
function setup(over: { registry?: TargetConfig[]; resolver?: CredentialResolver; timeoutMs?: number; maxResponseBytes?: number } = {}) {
  const collections = createCollectionStore();
  collections.save(collection);
  return createRequestExecutor({
    collections,
    registry: over.registry ?? [mockTarget()],
    credentialStore: mkStore(),
    ...(over.resolver === undefined ? {} : { credentialResolver: over.resolver }),
    outbound: { timeoutMs: over.timeoutMs ?? 2000, maxResponseBytes: over.maxResponseBytes ?? 100_000 },
  });
}
const req = (over: Partial<ExecuteRequest>): ExecuteRequest => ({
  collectionId: 'col_1',
  operationId: 'plain',
  environmentId: 'mock',
  pathParams: {},
  queryParams: {},
  headers: {},
  ...over,
});
async function refusal(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('request executor', () => {
  it('executes a valid GET without Express', async () => {
    const r = await setup().execute(req({}));
    expect(r).toMatchObject({ outcome: 'response', statusCode: 200, body: { kind: 'json', value: { ok: true } } });
    if (r.outcome === 'response') expect(r.durationMs).toBeGreaterThanOrEqual(0);
    expect(requests).toHaveLength(1);
  });
  it('encodes path parameters and refuses dot segments', async () => {
    const ex = setup();
    await ex.execute(req({ operationId: 'item', pathParams: { id: 'a b/c?d' } }));
    expect(requests[0]?.url).toBe('/items/a%20b%2Fc%3Fd');
    for (const id of ['..', '.', '']) {
      expect((await refusal(ex.execute(req({ operationId: 'item', pathParams: { id } })))).code).toBe('VALIDATION_FAILED');
    }
    expect(requests).toHaveLength(1);
  });
  it('encodes query values intact', async () => {
    await setup().execute(req({ operationId: 'search', queryParams: { need: 'a&b=c d ü', q: 'x' } }));
    const u = new URL(requests[0]?.url ?? '', origin);
    expect(u.searchParams.getAll('need')).toEqual(['a&b=c d ü']);
    expect(u.searchParams.getAll('q')).toEqual(['x']);
  });
  it('treats an upstream 404 as a response', async () => {
    handler = (_r, res) => {
      res.statusCode = 404;
      res.end();
    };
    expect(await setup().execute(req({}))).toMatchObject({ outcome: 'response', statusCode: 404, body: { kind: 'empty' } });
  });
  it('maps a timeout to a transport error', async () => {
    handler = () => undefined;
    expect(await setup({ timeoutMs: 50 }).execute(req({}))).toMatchObject({ outcome: 'transport-error', error: { code: 'TIMEOUT' } });
  });
  it('maps an oversize response to RESPONSE_TOO_LARGE', async () => {
    handler = (_r, res) => res.end('x'.repeat(5000));
    expect(await setup({ maxResponseBytes: 1000 }).execute(req({}))).toMatchObject({ outcome: 'transport-error', error: { code: 'RESPONSE_TOO_LARGE' } });
  });
  it('refuses an unknown environment, collection and operation', async () => {
    expect((await refusal(setup().execute(req({ environmentId: 'nope' })))).code).toBe('UNKNOWN_ENVIRONMENT');
    expect((await refusal(setup().execute(req({ collectionId: 'zz' })))).status).toBe(404);
    expect((await refusal(setup().execute(req({ operationId: 'zz' })))).status).toBe(404);
    expect(requests).toHaveLength(0);
  });
  it('refuses a disabled environment and a disallowed method without sending anything', async () => {
    const disabled = setup({ registry: [mockTarget({ status: 'disabled' })] });
    expect((await refusal(disabled.execute(req({})))).code).toBe('DESTINATION_DENIED');
    const getOnly = setup({ registry: [mockTarget({ allowedMethods: ['GET'] })] });
    expect((await refusal(getOnly.execute(req({ operationId: 'create', body: {} })))).code).toBe('DESTINATION_DENIED');
    expect(requests).toHaveLength(0);
  });
  it('reports a redirect without following it', async () => {
    handler = (_r, res) => {
      res.statusCode = 302;
      res.setHeader('location', `${origin}/elsewhere?x=1`);
      res.end();
    };
    const r = await setup().execute(req({}));
    expect(r).toMatchObject({ outcome: 'response', statusCode: 302, redirectBlocked: { location: '/elsewhere?x=1' } });
    expect(requests).toHaveLength(1);
  });
  it('injects the credential, never returns it, and redacts echoes', async () => {
    handler = (r, res) => {
      const auth = String(r.headers['authorization']);
      res.setHeader('content-type', 'application/json');
      res.setHeader('set-cookie', `sid=${auth}`);
      res.setHeader('x-request-id', auth);
      res.end(JSON.stringify({ echo: auth, token: 'other', nested: [{ authorization: auth }] }));
    };
    const ex = setup({ resolver: () => ({ scheme: 'bearer', value: secret }) });
    const r = await ex.execute(req({ operationId: 'secure', credentialRef: 'ref1' }));
    expect(requests[0]?.headers['authorization']).toBe(`Bearer ${secret}`);
    expect(JSON.stringify(r)).not.toContain(secret);
    expect(r.outcome === 'response' && r.safeHeaders['set-cookie']).toBeFalsy();
    expect(r).toMatchObject({ body: { kind: 'json', value: { token: REDACTED } } });
    expect(r.request.headers).not.toHaveProperty('authorization');
  });
  it('redacts a secret echoed in the status text', async () => {
    handler = (r, res) => {
      res.statusMessage = String(r.headers['authorization']);
      res.end('{}');
    };
    const r = await setup({ resolver: () => ({ scheme: 'bearer', value: secret }) }).execute(req({ operationId: 'secure', credentialRef: 'ref1' }));
    expect(JSON.stringify(r)).not.toContain(secret);
  });
  it('redacts a secret echoed in a text body', async () => {
    handler = (r, res) => {
      res.setHeader('content-type', 'text/plain');
      res.end(String(r.headers['authorization']));
    };
    const r = await setup({ resolver: () => ({ scheme: 'bearer', value: secret }) }).execute(req({ operationId: 'secure', credentialRef: 'ref1' }));
    expect(JSON.stringify(r)).not.toContain(secret);
  });
  it.each([
    ['authorization', 'x'],
    ['Host', 'evil.test'],
    ['X-Forwarded-For', '1.2.3.4'],
    ['x-api-key', 'k'],
  ])('refuses the protected header %s', async (name, value) => {
    const e = await refusal(setup().execute(req({ headers: { [name]: value } })));
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(requests).toHaveLength(0);
  });
  it('refuses CRLF in header values and bad names', async () => {
    expect((await refusal(setup().execute(req({ headers: { 'x-a': 'a\r\nb: c' } })))).code).toBe('VALIDATION_FAILED');
    expect((await refusal(setup().execute(req({ headers: { 'bad name': 'a' } })))).code).toBe('VALIDATION_FAILED');
    expect(requests).toHaveLength(0);
  });
  it('lists missing required parameters and unknown keys in details', async () => {
    const e = await refusal(setup().execute(req({ operationId: 'search', queryParams: { zzz: '1' } })));
    expect(e.details).toEqual(expect.arrayContaining([{ path: 'queryParams.need', message: expect.any(String) as string }, { path: 'queryParams.zzz', message: expect.any(String) as string }]));
    const p = await refusal(setup().execute(req({ operationId: 'item' })));
    expect(p.details?.[0]?.path).toBe('pathParams.id');
  });
  it('refuses a protected operation without a credential and sends nothing', async () => {
    const e = await refusal(setup().execute(req({ operationId: 'secure' })));
    expect(e).toMatchObject({ status: 422, code: 'CREDENTIAL_UNAVAILABLE' });
    expect((await refusal(setup().execute(req({ operationId: 'secure', credentialRef: 'ref1' })))).code).toBe('CREDENTIAL_UNAVAILABLE');
    expect(requests).toHaveLength(0);
  });
  it('refuses unsupported serialization', async () => {
    const e = await refusal(setup().execute(req({ operationId: 'search', queryParams: { need: '1', f: 'a' } })));
    expect(e.code).toBe('UNSUPPORTED_SERIALIZATION');
    expect(requests).toHaveLength(0);
  });
  it('sends a JSON body only to operations that declare one', async () => {
    const ex = setup();
    await ex.execute(req({ operationId: 'create', body: { a: 1 } }));
    expect(requests[0]?.body).toBe('{"a":1}');
    expect(requests[0]?.headers['content-type']).toBe('application/json');
    expect((await refusal(ex.execute(req({ operationId: 'nobody', body: { a: 1 } })))).code).toBe('VALIDATION_FAILED');
  });
  it('ignores declared servers: the environment origin decides', async () => {
    await setup().execute(req({}));
    expect(requests).toHaveLength(1);
  });
});
