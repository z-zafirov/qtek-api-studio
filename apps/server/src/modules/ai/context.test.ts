import { AiContextSchema, ApiCollectionSchema, ApiOperationSchema, type ApiOperation, type TestRunDetail, type TestRunResult } from '@studio/contracts';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildCoverageContext, buildFailureContext, contextText } from './context.js';

const canary = ['ctx', '-can', 'ary-', randomUUID()].join('');

const operation: ApiOperation = ApiOperationSchema.parse({
  id: 'listStations',
  method: 'GET',
  path: '/stations/{id}',
  summary: 'List stations',
  description: `Internal note ${canary}`,
  security: [{ schemes: [{ name: `scheme-${canary}`, scopes: [canary] }] }],
  requiresAuth: true,
  parameters: [
    {
      name: 'id',
      in: 'path',
      required: true,
      description: canary,
      example: canary,
      examples: { a: { value: canary } },
      schema: { type: 'integer', minimum: 1, maximum: 90, default: canary, example: canary, 'x-note': canary },
    },
    { name: 'kind', in: 'query', schema: { type: 'string', enum: ['ac', 'dc', 7, true, { nested: canary }], pattern: '^[a-z]+$', format: 'slug' } },
    { name: `X-Header-${canary}`, in: 'header', example: canary },
    { name: 'session', in: 'cookie', example: canary },
  ],
  requestSchema: { required: false, description: canary, content: { 'application/json': { schema: {}, example: { token: canary } } } },
  responses: {
    '200': { statusCode: '200', description: canary, content: {} },
    '404': { statusCode: '404', content: {} },
    default: { statusCode: 'default', description: canary, content: {} },
    '4XX': { statusCode: '4XX', content: {} },
  },
});
const collection = ApiCollectionSchema.parse({
  id: 'col1',
  title: canary,
  version: '1',
  openapiVersion: '3.0.3',
  description: canary,
  provenance: { kind: 'file', dataClass: 'synthetic', filename: canary, importedAt: '2026-12-16T00:00:00.000Z' },
  declaredServers: [{ url: `https://${canary}.example.test` }],
  tags: [],
  securitySchemes: [],
  operations: [operation],
});

const result: TestRunResult = {
  testCaseId: 'tc_1',
  operationId: 'listStations',
  verdict: 'failed',
  statusCode: 500,
  durationMs: 3,
  assertionResults: [
    { type: 'status', passed: false, message: 'Expected status 200, got 500' },
    { type: 'schema', passed: true },
  ],
  category: 'positive',
  method: 'GET',
  path: '/stations/{id}',
  reviewed: false,
  intentionalFailure: false,
  errorCode: 'INTERNAL_ERROR',
  message: `body said ${canary}`,
  evidence: {
    method: 'GET',
    url: `http://127.0.0.1:4010/stations/1?token=${canary}`,
    statusCode: 500,
    contentType: 'application/json',
    safeHeaders: { 'x-request-id': canary },
    bodyKind: 'json',
  },
};
const run = { id: 'run_0123456789abcdef', collectionId: 'col1', environmentId: 'charge-fallback', results: [result] } as unknown as TestRunDetail;

describe('buildCoverageContext (allowlist)', () => {
  const context = buildCoverageContext({ collection, operation, environmentId: 'charge-fallback' });
  const text = JSON.stringify(context);
  it('never carries the canary from descriptions, examples, defaults, header or cookie parameters, bodies or security', () => {
    expect(text).not.toContain(canary);
    expect(text).not.toContain('X-Header');
    expect(text).not.toContain('session');
  });
  it('keeps method, path, summary, path/query parameters with constraints, and numeric status codes', () => {
    expect(context).toEqual({
      kind: 'coverage-suggestions',
      environmentId: 'charge-fallback',
      operation: {
        operationId: 'listStations',
        method: 'GET',
        path: '/stations/{id}',
        summary: 'List stations',
        requiresAuth: true,
        hasRequestBody: true,
        parameters: [
          { name: 'id', in: 'path', required: true, constraints: { type: 'integer', minimum: 1, maximum: 90 } },
          { name: 'kind', in: 'query', required: false, constraints: { type: 'string', enum: ['ac', 'dc', 7, true], format: 'slug', pattern: '^[a-z]+$' } },
        ],
        documentedStatusCodes: [200, 404],
      },
    });
    expect(AiContextSchema.safeParse(context).success).toBe(true);
  });
  it('drops a constraint whose type does not match', () => {
    const odd = ApiOperationSchema.parse({ ...operation, parameters: [{ name: 'n', in: 'query', schema: { type: 5, minimum: '1', maxLength: 'x', enum: 'ac' } }] });
    expect(buildCoverageContext({ collection, operation: odd, environmentId: 'e' })).toMatchObject({ operation: { parameters: [{ name: 'n', constraints: {} }] } });
  });
});

describe('buildFailureContext (allowlist)', () => {
  const context = buildFailureContext({ run, result, operation });
  it('never carries evidence (url, safe headers) or the result message', () => {
    expect(JSON.stringify(context)).not.toContain(canary);
  });
  it('keeps verdict, status, error classification and assertion type, outcome and message', () => {
    expect(context).toEqual({
      kind: 'failure-analysis',
      operation: { method: 'GET', path: '/stations/{id}', summary: 'List stations' },
      result: {
        testCaseId: 'tc_1',
        category: 'positive',
        verdict: 'failed',
        statusCode: 500,
        errorClassification: 'INTERNAL_ERROR',
        intentionalFailure: false,
        assertions: [{ type: 'status', passed: false, message: 'Expected status 200, got 500' }, { type: 'schema', passed: true }],
      },
    });
    expect(AiContextSchema.safeParse(context).success).toBe(true);
  });
});

describe('contextText', () => {
  it('strips control characters, truncates, and keeps markup as data', () => {
    const out = contextText(`a\u0000b\u001b[31m\u0085<script>alert(1)</script>${'x'.repeat(300)}`, 200);
    expect(out).toHaveLength(200);
    expect(out.startsWith('ab[31m<script>alert(1)</script>')).toBe(true);
    expect(out).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/); // eslint-disable-line no-control-regex
  });
  it('truncates the summary of a built context to 200 characters', () => {
    const long = ApiOperationSchema.parse({ ...operation, summary: `${'s'.repeat(250)}\u0007` });
    const ctx = buildCoverageContext({ collection, operation: long, environmentId: 'e' });
    expect(ctx.kind === 'coverage-suggestions' && ctx.operation.summary).toHaveLength(200);
  });
});
