import { describe, expect, it } from 'vitest';
import { ExportPlaywrightAnyRequestSchema, ExportStoredRequestSchema, ExportPlaywrightRequestSchema, ExportPlaywrightResponseSchema } from './export.js';

const testCase = (id: string) => ({
  id,
  operationId: 'op',
  category: 'positive',
  request: { operationId: 'op', environmentId: 'env', pathParams: {}, queryParams: {}, headers: {} },
  assertions: [{ type: 'status', expected: 200 }],
  requiresReview: false,
  rationale: 'r',
});

const response = (over: Record<string, unknown> = {}) => ({
  filename: 'studio-charge-fallback-abcd1234.spec.ts',
  source: 'import {} from "x";',
  environmentId: 'charge-fallback',
  dataSource: 'fallback',
  approvedEnvironments: [{ id: 'charge-fallback', origin: 'http://127.0.0.1:4010', allowedMethods: ['GET'], verification: 'synthetic-fallback' }],
  cases: [
    {
      caseId: 'tc_0123456789abcdef',
      operationId: 'op',
      title: 't',
      method: 'GET',
      pathTemplate: '/x',
      status: 'exported',
      intentionalFailure: false,
      requiresAuth: false,
      assertions: [{ type: 'status', mode: 'checked' }],
    },
  ],
  warnings: [],
  setup: { dependencies: ['@playwright/test@1.66.0'], envVars: [{ name: 'STUDIO_ENVIRONMENT_ID', required: false, description: 'd' }], command: 'c', notes: [] },
  ...over,
});

describe('ExportPlaywrightResponseSchema', () => {
  it('parses a valid response', () => {
    expect(ExportPlaywrightResponseSchema.safeParse(response()).success).toBe(true);
  });
  it('is strict: an unknown key is rejected', () => {
    expect(ExportPlaywrightResponseSchema.safeParse(response({ extra: 1 })).success).toBe(false);
  });
  it.each(['../x.spec.ts', 'a b.spec.ts', 'x.ts'])('rejects filename %s', (filename) => {
    expect(ExportPlaywrightResponseSchema.safeParse(response({ filename })).success).toBe(false);
  });
  it('rejects an env var name outside the two known ones', () => {
    const bad = response({ setup: { dependencies: [], envVars: [{ name: 'OTHER', required: false, description: 'd' }], command: 'c', notes: [] } });
    expect(ExportPlaywrightResponseSchema.safeParse(bad).success).toBe(false);
  });
});

describe('ExportPlaywrightRequestSchema (alias of the run request)', () => {
  it('rejects 21 cases and duplicate ids', () => {
    const many = { collectionId: 'c', environmentId: 'e', cases: Array.from({ length: 21 }, (_v, i) => testCase(`tc_${i}`)) };
    expect(ExportPlaywrightRequestSchema.safeParse(many).success).toBe(false);
    const dup = { collectionId: 'c', environmentId: 'e', cases: [testCase('a'), testCase('a')] };
    expect(ExportPlaywrightRequestSchema.safeParse(dup).success).toBe(false);
  });
});

describe('ExportStoredRequestSchema', () => {
  const ref = (i: number) => ({ id: `tcr_${i.toString(16).padStart(16, '0')}`, revision: 1 });
  const body = (n: number) => ({ collectionId: 'col', environmentId: 'env', refs: Array.from({ length: n }, (_v, i) => ref(i)) });
  it('is strict and capped at 20; legacy still parses', () => {
    expect(ExportStoredRequestSchema.safeParse(body(20)).success).toBe(true);
    expect(ExportStoredRequestSchema.safeParse(body(21)).success).toBe(false);
    expect(ExportStoredRequestSchema.safeParse(body(0)).success).toBe(false);
    expect(ExportStoredRequestSchema.safeParse({ ...body(1), extra: 1 }).success).toBe(false);
    const legacy = { collectionId: 'col', environmentId: 'env', cases: [testCase('a')] };
    expect(ExportPlaywrightAnyRequestSchema.safeParse(legacy).success).toBe(true);
    expect(ExportPlaywrightAnyRequestSchema.safeParse(body(1)).success).toBe(true);
    expect(ExportPlaywrightAnyRequestSchema.safeParse({ ...legacy, refs: body(1).refs }).success).toBe(false);
  });
  it('refuses a duplicate case id', () => {
    expect(ExportStoredRequestSchema.safeParse({ ...body(1), refs: [ref(0), ref(0)] }).success).toBe(false);
  });
});
