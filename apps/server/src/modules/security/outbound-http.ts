import type { HttpMethod, TargetConfig } from '@studio/contracts';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http, { type IncomingHttpHeaders } from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { OUTBOUND_HTTP_POLICY } from '../execution/policy.js';

/**
 * The single outbound gateway. Every outbound request in the server goes through here, after
 * evaluateDestination. It never follows redirects and connects only to addresses it has vetted.
 */

export type LookupFunction = (
  hostname: string,
  options: { all?: boolean; family?: number; hints?: number },
  callback: (err: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void,
) => void;

export interface OutboundOptions {
  timeoutMs: number;
  maxResponseBytes: number;
  /** Resolver used to vet and pin the connection address. Defaults to dns.lookup. */
  lookup?: LookupFunction;
}

export type OutboundErrorCode = 'TIMEOUT' | 'CONNECTION_FAILED' | 'RESPONSE_TOO_LARGE' | 'TLS_ERROR' | 'ADDRESS_BLOCKED';

export type OutboundResult =
  | { kind: 'response'; status: number; statusText: string; headers: IncomingHttpHeaders; body: Buffer }
  | { kind: 'error'; code: OutboundErrorCode; message: string };

export interface OutboundInput {
  url: URL;
  method: HttpMethod;
  headers: Record<string, string>;
  body?: Buffer;
  target: TargetConfig;
}

export const DEFAULT_OUTBOUND_OPTIONS: OutboundOptions = {
  timeoutMs: OUTBOUND_HTTP_POLICY.timeoutMs,
  maxResponseBytes: OUTBOUND_HTTP_POLICY.maxResponseBytes,
};

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
blocked.addAddress('::', 'ipv6');
blocked.addAddress('::1', 'ipv6');
for (const [net, prefix] of [
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** True for loopback, private, link-local, multicast, reserved and unparseable addresses. */
export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return true;
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped?.[1] !== undefined) return blocked.check(mapped[1], 'ipv4');
    const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
    if (hexMapped?.[1] !== undefined && hexMapped[2] !== undefined) {
      const hi = parseInt(hexMapped[1], 16);
      const lo = parseInt(hexMapped[2], 16);
      return blocked.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, 'ipv4');
    }
    return blocked.check(ip, 'ipv6');
  }
  return blocked.check(ip, 'ipv4');
}

function makePinnedLookup(allowPrivate: boolean, resolve: LookupFunction): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true, family: 0, hints: options.hints ?? 0 }, (err, result) => {
      if (err) {
        callback(err);
        return;
      }
      const addresses = Array.isArray(result) ? result : [];
      if (addresses.length === 0) {
        callback(Object.assign(new Error('No address resolved'), { code: 'ENOTFOUND' }) as NodeJS.ErrnoException);
        return;
      }
      if (!allowPrivate && addresses.some((a) => isBlockedAddress(a.address))) {
        callback(Object.assign(new Error('Address is not public'), { code: 'EADDRBLOCKED' }) as NodeJS.ErrnoException);
        return;
      }
      const ordered = [...addresses].sort((a, b) => a.family - b.family);
      if (options.all === true) {
        callback(null, ordered);
        return;
      }
      const first = ordered[0] as LookupAddress;
      callback(null, first.address, first.family);
    });
  };
}

const defaultResolve: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { all: true, order: 'ipv4first', hints: options.hints ?? 0 }, (err, addresses) => {
    callback(err, addresses);
  });
};

function fail(code: OutboundErrorCode, message: string): OutboundResult {
  return { kind: 'error', code, message };
}

function classifyError(err: NodeJS.ErrnoException): OutboundResult {
  if (err.code === 'EADDRBLOCKED') return fail('ADDRESS_BLOCKED', 'Destination address is not permitted');
  const code = err.code ?? '';
  if (code.startsWith('ERR_TLS') || code.startsWith('CERT_') || code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'ERR_SSL_WRONG_VERSION_NUMBER') {
    return fail('TLS_ERROR', `TLS error: ${code}`);
  }
  return fail('CONNECTION_FAILED', `Connection failed${code === '' ? '' : `: ${code}`}`);
}

export function outboundRequest(input: OutboundInput, opts: OutboundOptions): Promise<OutboundResult> {
  const { url, method, headers, body, target } = input;
  return new Promise<OutboundResult>((resolvePromise) => {
    let settled = false;
    let req: http.ClientRequest | undefined;
    const timer = setTimeout(() => settle(fail('TIMEOUT', `Request timed out after ${opts.timeoutMs} ms`)), opts.timeoutMs);
    function settle(result: OutboundResult): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result.kind === 'error') req?.destroy();
      resolvePromise(result);
    }

    if (url.origin !== target.origin) {
      settle(fail('ADDRESS_BLOCKED', 'URL origin does not match the target origin'));
      return;
    }
    const allowPrivate = target.allowPrivateNetwork === true;
    const hostname = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
    if (isIP(hostname) !== 0 && !allowPrivate && isBlockedAddress(hostname)) {
      settle(fail('ADDRESS_BLOCKED', 'Destination address is not permitted'));
      return;
    }

    const transport = url.protocol === 'https:' ? https : http;
    try {
      req = transport.request(
        url,
        {
          method,
          headers,
          agent: false,
          lookup: makePinnedLookup(allowPrivate, opts.lookup ?? defaultResolve) as never,
          ...(url.protocol === 'https:' ? { servername: isIP(hostname) === 0 ? hostname : undefined } : {}),
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > opts.maxResponseBytes) {
              settle(fail('RESPONSE_TOO_LARGE', `Response exceeded ${opts.maxResponseBytes} bytes`));
              res.destroy();
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () =>
            settle({
              kind: 'response',
              status: res.statusCode ?? 0,
              statusText: res.statusMessage ?? '',
              headers: res.headers,
              body: Buffer.concat(chunks),
            }),
          );
          res.on('error', (err: NodeJS.ErrnoException) => settle(classifyError(err)));
          res.on('aborted', () => settle(fail('CONNECTION_FAILED', 'Connection failed: aborted')));
        },
      );
    } catch (err) {
      settle(classifyError(err as NodeJS.ErrnoException));
      return;
    }
    req.on('error', (err: NodeJS.ErrnoException) => settle(classifyError(err)));
    if (body !== undefined) req.write(body);
    req.end();
  });
}
