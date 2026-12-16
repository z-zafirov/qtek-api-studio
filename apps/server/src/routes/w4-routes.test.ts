import {
  ErrorEnvelopeSchema,
  ExportPlaywrightResponseSchema,
  GenerateTestsResponseSchema,
  ImportResponseSchema,
  type RunCaseInput,
  type TargetConfig,
  type TestCase,
} from '@studio/contracts';
import express from 'express';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createFallbackApp } from '../fallback/fallback-app.js';
import type { CredentialStore } from '../modules/security/credentials.js';
import { startTestServer, type TestServer } from '../test-utils/start-test-server.js';

const config = { host: '127.0.0.1', port: 0, aiMode: 'disabled', chargeDemoEnabled: false } as const;
const fixtureText = readFileSync(new URL('../../../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');
const canary = ['can', 'ary-', 'zz', '9876'].join('');
const store: CredentialStore = { listRefs: () => [{ id: 'ref1', label: 'Test credential' }], has: (ref) => ref === 'ref1' };

const secureSpec = JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Secure demo (synthetic)', version: '1' },
  components: { securitySchemes: { Bearer: { type: 'http', scheme: 'bearer' } } },
  paths: {
    '/secure': {
      get: {
        operationId: 'getSecure',
        security: [{ Bearer: [] }],
        responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } } } } },
      },
    },
  },
});

let fallback: TestServer;
let studio: TestServer;
let hits = 0;
let seenAuth: string[] = [];
/** While set, the fallback target holds every request until it resolves (a run stays in flight). */
let hold: Promise<void> | undefined;
let onHeld: (() => void) | undefined;
let collectionId = '';
let secureId = '';
let secureOperationId = '';
let listStations: TestCase;
let secureCase: TestCase;

const post = (path: string, body: unknown, raw = false): Promise<Response> =>
  fetch(`${studio.baseUrl}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ? (body as string) : JSON.stringify(body) });
const exportBody = (list: TestCase[], over: Record<string, unknown> = {}, reviewed = false, id = collectionId) => ({
  collectionId: id,
  environmentId: 'charge-fallback',
  cases: list.map((c): RunCaseInput => ({ ...c, reviewed })),
  ...over,
});
async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = ErrorEnvelopeSchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  return body.error;
}
async function generate(collection: string, operationId: string): Promise<TestCase> {
  const out = GenerateTestsResponseSchema.parse(
    await (await post('/tests/generate', { collectionId: collection, operationId, categories: ['positive'], environmentId: 'charge-fallback' })).json(),
  );
  return out.cases[0] as TestCase;
}

beforeAll(async () => {
  const counted = express();
  counted.use(async (req, _res, next) => {
    hits += 1;
    const auth = req.headers['authorization'];
    if (typeof auth === 'string') seenAuth.push(auth);
    if (hold !== undefined) {
      onHeld?.();
      await hold;
    }
    next();
  });
  counted.get('/secure', (_req, res) => {
    res.json({ ok: true });
  });
  counted.use(createFallbackApp());
  fallback = await startTestServer(counted);
  const target: TargetConfig = {
    id: 'charge-fallback',
    label: 'Fallback',
    status: 'enabled',
    verification: 'synthetic-fallback',
    origin: fallback.baseUrl,
    allowedMethods: ['GET'],
    allowPrivateNetwork: true,
  };
  studio = await startTestServer(
    createApp({
      config,
      registry: [target],
      specSources: [],
      credentialStore: store,
      authConfig: {
        profiles: [],
        configErrors: {},
        rules: [
          {
            id: 'secure-get',
            environmentId: 'charge-fallback',
            api: { title: 'Secure demo (synthetic)', version: '1' },
            operations: [{ method: 'GET', path: '/secure' }],
            credentialRefs: ['ref1'],
            note: 'test setup',
          },
        ],
      },
      credentialResolver: () => ({ scheme: 'bearer', value: canary }),
    }),
  );
  const imported = ImportResponseSchema.parse(await (await post('/openapi/import', { source: 'file', filename: 'x.json', content: fixtureText })).json());
  collectionId = imported.collection.id;
  listStations = await generate(collectionId, imported.collection.operations.find((o) => o.originalOperationId === 'listStations')?.id ?? '');
  const secure = ImportResponseSchema.parse(await (await post('/openapi/import', { source: 'file', filename: 's.json', content: secureSpec })).json());
  secureId = secure.collection.id;
  secureOperationId = secure.collection.operations[0]?.id ?? '';
  secureCase = await generate(secureId, secureOperationId);
});
afterAll(async () => {
  await Promise.all([fallback.close(), studio.close()]);
});
beforeEach(() => {
  hits = 0;
  seenAuth = [];
});

describe('POST /api/export/playwright (FALLBACK)', () => {
  it('exports listStations and the CH-07 demo as one spec file, with the FALLBACK label', async () => {
    const res = await post('/export/playwright', exportBody([listStations], { includeIntentionalFailure: true }));
    expect(res.status).toBe(200);
    const out = ExportPlaywrightResponseSchema.parse(await res.json());
    expect(out).toMatchObject({ environmentId: 'charge-fallback', dataSource: 'fallback' });
    expect(out.filename).toMatch(/^studio-charge-fallback-[a-z0-9-]+\.spec\.ts$/);
    expect(out.cases.map((c) => [c.status, c.intentionalFailure])).toEqual([
      ['exported', false],
      ['exported', true],
    ]);
    expect(out.cases[1]?.title).toContain('CH-07 demo: intentional failure, not a Charge defect');
    expect(out.source).toContain('FALLBACK');
    expect(out.source).toContain('maxRedirects: 0');
    expect(out.source).toContain("test.use({ trace: 'off' });");
    expect(out.setup.notes.some((n) => n.includes('STUDIO_BEARER_TOKEN') && n.includes('list or JSON reporter'))).toBe(true);
    expect(out.approvedEnvironments.map((e) => e.id)).toEqual(['charge-fallback']);
    expect(out.setup.envVars.map((v) => v.name)).toEqual(['STUDIO_ENVIRONMENT_ID']);
    expect(hits).toBe(0);
  });

  it('an unreviewed case that needs review is exported as skipped with a warning', async () => {
    const needsReview: TestCase = { ...listStations, requiresReview: true };
    // A flipped flag is a different case: the twin check refuses it, so use a case the generator itself marks.
    await expectError(await post('/export/playwright', exportBody([needsReview])), 400, 'VALIDATION_FAILED');
    const out = ExportPlaywrightResponseSchema.parse(await (await post('/export/playwright', exportBody([secureCase], {}, false, secureId))).json());
    expect(out.cases[0]).toMatchObject({ status: 'skipped', reason: 'not-reviewed' });
    expect(out.warnings.some((w) => w.startsWith(`${secureCase.id}: skipped`))).toBe(true);
  });
});

describe('POST /api/export/playwright refusals', () => {
  it('an edited case → 400 VALIDATION_FAILED at cases.0', async () => {
    const err = await expectError(await post('/export/playwright', exportBody([{ ...listStations, rationale: 'edited' }])), 400, 'VALIDATION_FAILED');
    expect(err.details?.[0]?.path).toBe('cases.0');
  });
  it('invalid body → 400 VALIDATION_FAILED with details; malformed JSON → 400 INVALID_JSON', async () => {
    const err = await expectError(await post('/export/playwright', {}), 400, 'VALIDATION_FAILED');
    expect(err.message).toBe('Invalid export request');
    expect(err.details?.length).toBeGreaterThan(0);
    await expectError(await post('/export/playwright', '{', true), 400, 'INVALID_JSON');
  });
  it('unknown collection → 404 NOT_FOUND; unknown environment → 400 UNKNOWN_ENVIRONMENT', async () => {
    await expectError(await post('/export/playwright', exportBody([listStations], {}, false, 'col_missing')), 404, 'NOT_FOUND');
    await expectError(await post('/export/playwright', exportBody([listStations], { environmentId: 'nope' })), 400, 'UNKNOWN_ENVIRONMENT');
  });
  it('accepts a body above the global 100 kb limit (own 1 MB parser): the strict schema refuses it, not the size limit', async () => {
    const padded = JSON.stringify({ ...exportBody([listStations]), padding: 'x'.repeat(150_000) });
    await expectError(await post('/export/playwright', padded, true), 400, 'VALIDATION_FAILED');
  });
  it('a body above 1 MB → 413 PAYLOAD_TOO_LARGE', async () => {
    await expectError(await post('/export/playwright', JSON.stringify({ padding: 'x'.repeat(1_100_000) }), true), 413, 'PAYLOAD_TOO_LARGE');
  });
  it('the demo needs an eligible source case', async () => {
    const err = await expectError(await post('/export/playwright', exportBody([secureCase], { includeIntentionalFailure: true }, false, secureId)), 400, 'VALIDATION_FAILED');
    expect(err.details?.[0]?.path).toBe('includeIntentionalFailure');
  });
});

describe('export never carries a credential', () => {
  it('the credential seam is live, yet no canary reaches the export; the bearer is named by env var only', async () => {
    const executed = await post('/requests/execute', { collectionId: secureId, operationId: secureOperationId, environmentId: 'charge-fallback', pathParams: {}, queryParams: {}, headers: {}, credentialRef: 'ref1' });
    expect(executed.status).toBe(200);
    expect(seenAuth).toEqual([`Bearer ${canary}`]);
    const res = await post('/export/playwright', exportBody([secureCase], {}, true, secureId));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(canary);
    const out = ExportPlaywrightResponseSchema.parse(JSON.parse(text));
    expect(out.cases[0]).toMatchObject({ status: 'exported', requiresAuth: true });
    expect(out.source).toContain('STUDIO_BEARER_TOKEN');
    expect(out.setup.envVars.map((v) => [v.name, v.required])).toEqual([
      ['STUDIO_ENVIRONMENT_ID', false],
      ['STUDIO_BEARER_TOKEN', true],
    ]);
  });
});

describe('stored export over route', () => {
  it('stored export over route', async () => {
    const listOp = (await (await fetch(`${studio.baseUrl}/api/collections/${collectionId}`)).json()) as { collection?: { operations: { id: string; originalOperationId?: string }[] } };
    const operationId = listOp.collection?.operations.find((o) => o.originalOperationId === 'listStations')?.id ?? listStations.operationId;
    const created = await post('/tests', {
      collectionId,
      operationId,
      category: 'positive',
      name: 'Manual list',
      request: { environmentId: 'charge-fallback', pathParams: {}, queryParams: {}, headers: {} },
      authIntent: 'none',
      assertions: [{ type: 'status', expected: 200 }],
    });
    expect(created.status).toBe(201);
    const made = (await created.json()) as { testCase: { id: string; revision: number } };
    const approved = await post(`/tests/${made.testCase.id}/approve`, { expectedRevision: made.testCase.revision });
    const ref = ((await approved.json()) as { testCase: { id: string; revision: number } }).testCase;
    const res = await post('/export/playwright', { collectionId, environmentId: 'charge-fallback', refs: [{ id: ref.id, revision: ref.revision }] });
    expect(res.status).toBe(200);
    const out = ExportPlaywrightResponseSchema.parse(await res.json());
    expect(out.cases[0]).toMatchObject({ status: 'exported', origin: 'manual', caseRef: { id: ref.id, revision: ref.revision } });
    expect(hits).toBe(0);
  });

  it('stored export 21 refs 400', async () => {
    const refs = Array.from({ length: 21 }, (_, i) => ({ id: `tcr_${i.toString(16).padStart(16, '0')}`, revision: 1 }));
    const err = await expectError(await post('/export/playwright', { collectionId, environmentId: 'charge-fallback', refs }), 400, 'VALIDATION_FAILED');
    expect(err.message).toContain('21');
  });
});

describe('export is read-only', () => {
  it('during a run in flight it answers 200, sends nothing and stores nothing (never 409)', async () => {
    let release: () => void = () => undefined;
    hold = new Promise<void>((resolve) => (release = resolve));
    const entered = new Promise<void>((resolve) => (onHeld = resolve));
    const running = post('/tests/run', exportBody([listStations]));
    try {
      await entered;
      const collectionsBefore = await (await fetch(`${studio.baseUrl}/api/collections`)).text();
      const hitsBefore = hits;
      const res = await post('/export/playwright', exportBody([listStations]));
      expect(res.status).toBe(200);
      ExportPlaywrightResponseSchema.parse(await res.json());
      expect(hits).toBe(hitsBefore);
      expect(await (await fetch(`${studio.baseUrl}/api/collections`)).text()).toBe(collectionsBefore);
      // The run really is still in flight: a second run is refused while the export was not.
      await expectError(await post('/tests/run', exportBody([listStations])), 409, 'RUN_IN_PROGRESS');
    } finally {
      hold = undefined;
      onHeld = undefined;
      release();
    }
    expect((await running).status).toBe(201);
  });
});
