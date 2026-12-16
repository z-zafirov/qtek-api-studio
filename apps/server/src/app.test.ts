import { Router } from 'express';
import { ErrorEnvelopeSchema, HealthResponseSchema, type TargetConfig } from '@studio/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { NotImplementedError } from './http/errors.js';
import { startTestServer, type TestServer } from './test-utils/start-test-server.js';

const config = { host: '127.0.0.1', port: 0, aiMode: 'disabled', chargeDemoEnabled: false } as const;
const fixedNow = new Date('2026-02-03T04:05:06.000Z');

const extra = Router();
extra.get('/boom', async () => {
  await Promise.resolve();
  throw new Error('secret internal detail');
});
extra.get('/todo', () => {
  throw new NotImplementedError('later');
});

let server: TestServer;
beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  server = await startTestServer(createApp({ config, now: () => fixedNow, extraRouters: [extra] }));
});
afterAll(async () => {
  await server.close();
  vi.restoreAllMocks();
});

describe('GET /api/health', () => {
  it('returns 200 and a valid HealthResponse', async () => {
    const res = await fetch(`${server.baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body: unknown = await res.json();
    const parsed = HealthResponseSchema.parse(body);
    expect(parsed.modes).toEqual({ ai: 'disabled', dataSource: 'fallback' });
    expect(parsed.timestamp).toBe(fixedNow.toISOString());
    expect(Object.keys(parsed as object).sort()).toEqual(['modes', 'service', 'status', 'timestamp', 'version']);
  });
  it('sets security headers and hides x-powered-by', async () => {
    const res = await fetch(`${server.baseUrl}/api/health`);
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
  it('derives dataSource from the registry', async () => {
    const verified: TargetConfig = {
      id: 'v',
      label: 'V',
      status: 'enabled',
      verification: 'verified',
      origin: 'https://example.test',
      allowedMethods: ['GET'],
    };
    const s = await startTestServer(createApp({ config, registry: [verified] }));
    try {
      const body = HealthResponseSchema.parse(await (await fetch(`${s.baseUrl}/api/health`)).json());
      expect(body.modes.dataSource).toBe('live');
    } finally {
      await s.close();
    }
  });
});

describe('error handling', () => {
  async function expectEnvelope(res: Response, status: number, code: string): Promise<void> {
    expect(res.status).toBe(status);
    const body = ErrorEnvelopeSchema.parse(await res.json());
    expect(body.error.code).toBe(code);
  }
  it('404s unknown API routes', async () => {
    await expectEnvelope(await fetch(`${server.baseUrl}/api/unknown`), 404, 'NOT_FOUND');
  });
  it('400s malformed JSON', async () => {
    const res = await fetch(`${server.baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad',
    });
    await expectEnvelope(res, 400, 'INVALID_JSON');
  });
  it('413s bodies over 100kb', async () => {
    const res = await fetch(`${server.baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pad: 'x'.repeat(120_000) }),
    });
    await expectEnvelope(res, 413, 'PAYLOAD_TOO_LARGE');
  });
  it('500s with the exact generic body', async () => {
    const res = await fetch(`${server.baseUrl}/api/boom`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
  });
  it('maps NotImplementedError to 501', async () => {
    await expectEnvelope(await fetch(`${server.baseUrl}/api/todo`), 501, 'NOT_IMPLEMENTED');
  });
});
