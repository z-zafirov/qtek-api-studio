import { ErrorEnvelopeSchema } from '@studio/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../test-utils/start-test-server.js';
import { createFallbackApp } from './fallback-app.js';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer(createFallbackApp());
});
afterAll(async () => {
  await server.close();
});

describe('fallback app', () => {
  it('serves the fixture rows', async () => {
    const stations = (await (await fetch(`${server.baseUrl}/fallback/v1/stations`)).json()) as { id: string }[];
    expect(stations.map((s) => s.id)).toEqual(['fallback-station-001', 'fallback-station-002', 'fallback-station-003']);
    const one = (await (await fetch(`${server.baseUrl}/fallback/v1/stations/fallback-station-001`)).json()) as { id: string };
    expect(one.id).toBe('fallback-station-001');
    const sessions = (await (await fetch(`${server.baseUrl}/fallback/v1/sessions`)).json()) as unknown[];
    expect(sessions).toHaveLength(2);
  });
  it('404s an unknown station with an envelope', async () => {
    const res = await fetch(`${server.baseUrl}/fallback/v1/stations/nope`);
    expect(res.status).toBe(404);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.code).toBe('NOT_FOUND');
  });
  it('is read-only', async () => {
    const res = await fetch(`${server.baseUrl}/fallback/v1/stations`, { method: 'POST' });
    expect(res.status).toBe(405);
    expect(ErrorEnvelopeSchema.parse(await res.json()).error.message).toContain('read-only');
  });
  it('serves the spec and a docs page declaring it', async () => {
    const html = await (await fetch(`${server.baseUrl}/fallback/docs`)).text();
    expect(html).toContain("url: './openapi.json'");
    const spec = (await (await fetch(`${server.baseUrl}/fallback/openapi.json`)).json()) as { openapi: string };
    expect(spec.openapi).toBe('3.0.3');
  });
});
