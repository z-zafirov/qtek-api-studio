import type { TargetConfig } from '@studio/contracts';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isBlockedAddress, outboundRequest, type LookupFunction, type OutboundOptions } from './outbound-http.js';

let server: Server;
let port = 0;
let hits: string[] = [];
let handler: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) => res.end('ok');

beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url ?? '');
    handler(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const target = (over: Partial<TargetConfig> = {}): TargetConfig => ({
  id: 't',
  label: 'T',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: `http://127.0.0.1:${port}`,
  allowedMethods: ['GET'],
  ...over,
});
const opts = (over: Partial<OutboundOptions> = {}): OutboundOptions => ({ timeoutMs: 2000, maxResponseBytes: 10_000, ...over });
const get = (t: TargetConfig, path = '/x', o: OutboundOptions = opts()) =>
  outboundRequest({ url: new URL(path, t.origin), method: 'GET', headers: {}, target: t }, o);
const lookupTo =
  (...addresses: string[]): LookupFunction =>
  (_h, _o, cb) =>
    cb(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );

describe('isBlockedAddress', () => {
  it.each(['169.254.169.254', '10.0.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fd00::1', '0.0.0.0', '100.64.0.1', 'garbage'])(
    'blocks %s',
    (ip) => {
      expect(isBlockedAddress(ip)).toBe(true);
    },
  );
  it.each(['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])('allows %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});

describe('outboundRequest', () => {
  it('blocks a loopback target without allowPrivateNetwork and contacts nothing', async () => {
    hits = [];
    const r = await get(target());
    expect(r).toMatchObject({ kind: 'error', code: 'ADDRESS_BLOCKED' });
    expect(hits).toEqual([]);
  });
  it('allows a loopback target with allowPrivateNetwork', async () => {
    const r = await get(target({ allowPrivateNetwork: true }));
    expect(r).toMatchObject({ kind: 'response', status: 200 });
  });
  it('blocks a hostname that resolves to a private address (rebinding) without contacting the server', async () => {
    hits = [];
    const t = target({ origin: `http://mock.test:${port}`, verification: 'verified' });
    const r = await get(t, '/x', opts({ lookup: lookupTo('10.0.0.5') }));
    expect(r).toMatchObject({ kind: 'error', code: 'ADDRESS_BLOCKED' });
    expect(hits).toEqual([]);
  });
  it('blocks when any resolved address is non-public', async () => {
    const t = target({ origin: `http://mock.test:${port}`, verification: 'verified' });
    const r = await get(t, '/x', opts({ lookup: lookupTo('93.184.216.34', '10.0.0.5') }));
    expect(r).toMatchObject({ kind: 'error', code: 'ADDRESS_BLOCKED' });
  });
  it('connects through the pinned lookup for a hostname target', async () => {
    const t = target({ origin: `http://mock.test:${port}`, allowPrivateNetwork: true });
    const r = await get(t, '/x', opts({ lookup: lookupTo('127.0.0.1') }));
    expect(r).toMatchObject({ kind: 'response', status: 200 });
  });
  it('times out and settles once', async () => {
    handler = () => undefined;
    const r = await get(target({ allowPrivateNetwork: true }), '/slow', opts({ timeoutMs: 50 }));
    expect(r).toMatchObject({ kind: 'error', code: 'TIMEOUT' });
    handler = (_req, res) => res.end('ok');
  });
  it('rejects an oversize body', async () => {
    handler = (_req, res) => res.end('x'.repeat(4096));
    const r = await get(target({ allowPrivateNetwork: true }), '/big', opts({ maxResponseBytes: 1024 }));
    expect(r).toMatchObject({ kind: 'error', code: 'RESPONSE_TOO_LARGE' });
    handler = (_req, res) => res.end('ok');
  });
  it('returns a 302 without following it', async () => {
    hits = [];
    handler = (_req, res) => {
      res.statusCode = 302;
      res.setHeader('location', '/followed');
      res.end();
    };
    const r = await get(target({ allowPrivateNetwork: true }), '/redir');
    expect(r).toMatchObject({ kind: 'response', status: 302 });
    expect(hits).toEqual(['/redir']);
    handler = (_req, res) => res.end('ok');
  });
  it('reports a refused connection', async () => {
    const t = target({ origin: 'http://127.0.0.1:1', allowPrivateNetwork: true });
    expect(await get(t)).toMatchObject({ kind: 'error', code: 'CONNECTION_FAILED' });
  });
  it('rejects a URL whose origin differs from the target', async () => {
    const t = target({ allowPrivateNetwork: true });
    const r = await outboundRequest({ url: new URL('http://127.0.0.1:1/x'), method: 'GET', headers: {}, target: t }, opts());
    expect(r).toMatchObject({ kind: 'error', code: 'ADDRESS_BLOCKED' });
  });
});
