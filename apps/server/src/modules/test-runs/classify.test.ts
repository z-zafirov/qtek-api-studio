import type { ApiOperation, ExecutionResult, TestCase } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import { classifyCase, type CaseOutcome } from './classify.js';
import type { RunnableCase } from './stored.js';

const operation: ApiOperation = {
  id: 'listStations',
  method: 'GET',
  path: '/stations',
  tags: [],
  deprecated: false,
  security: [],
  requiresAuth: false,
  securitySource: 'none',
  authOptional: false,
  parameters: [],
  responses: {},
};
const testCase = (over: Partial<TestCase> = {}): TestCase => ({
  id: 'tc_1',
  operationId: 'listStations',
  category: 'positive',
  request: { operationId: 'listStations', environmentId: 'env', pathParams: {}, queryParams: {}, headers: {} },
  assertions: [{ type: 'status', expected: 200 }],
  requiresReview: false,
  rationale: 'r',
  ...over,
});
const item = (over: Partial<RunnableCase> = {}): RunnableCase => ({ testCase: testCase(), reviewed: false, intentionalFailure: false, operation, ...over });

const resolved = { method: 'GET' as const, pathTemplate: '/stations', url: 'http://127.0.0.1:4010/stations', environmentId: 'env', pathParams: {}, queryParams: {}, headers: {} };
const response = (over: Partial<Extract<ExecutionResult, { outcome: 'response' }>> = {}): ExecutionResult => ({
  outcome: 'response',
  request: resolved,
  statusCode: 200,
  statusText: 'OK',
  durationMs: 4.5,
  contentType: 'application/json',
  safeHeaders: { 'content-type': 'application/json' },
  body: { kind: 'json', value: [{ id: 's1' }] },
  ...over,
});
const result = (r: ExecutionResult): CaseOutcome => ({ kind: 'result', result: r });

describe('classifyCase', () => {
  it('all assertions pass → passed', () => {
    const out = classifyCase(item(), result(response()), 9);
    expect(out).toMatchObject({
      testCaseId: 'tc_1',
      operationId: 'listStations',
      verdict: 'passed',
      statusCode: 200,
      durationMs: 4.5,
      category: 'positive',
      method: 'GET',
      path: '/stations',
      reviewed: false,
      intentionalFailure: false,
      assertionResults: [{ type: 'status', passed: true }],
      evidence: { method: 'GET', url: 'http://127.0.0.1:4010/stations', statusCode: 200, contentType: 'application/json', bodyKind: 'json' },
    });
    expect(out.errorCode).toBeUndefined();
  });
  it('one assertion fails → failed', () => {
    const out = classifyCase(item({ testCase: testCase({ assertions: [{ type: 'status', expected: 200 }, { type: 'json-exists', path: '/missing' }] }) }), result(response()), 9);
    expect(out.verdict).toBe('failed');
    expect(out.assertionResults.map((a) => a.passed)).toEqual([true, false]);
  });
  it.each([404, 422])('expected %i status assertion matching the response → passed', (status) => {
    const out = classifyCase(item({ testCase: testCase({ category: 'negative', assertions: [{ type: 'status', expected: status }] }) }), result(response({ statusCode: status })), 1);
    expect(out.verdict).toBe('passed');
    expect(out.statusCode).toBe(status);
  });
  it('transport-error → error with the transport code and no assertion results', () => {
    const transport: ExecutionResult = { outcome: 'transport-error', request: resolved, durationMs: 3, error: { code: 'TIMEOUT', message: 'timed out' } };
    const out = classifyCase(item(), result(transport), 9);
    expect(out).toMatchObject({ verdict: 'error', errorCode: 'TIMEOUT', message: 'timed out', durationMs: 3, assertionResults: [] });
    expect(out.statusCode).toBeUndefined();
    expect(out.evidence).toMatchObject({ bodyKind: 'none', contentType: null, safeHeaders: {} });
    expect(out.evidence?.statusCode).toBeUndefined();
  });
  it.each([
    ['DESTINATION_DENIED', 403],
    ['CREDENTIAL_UNAVAILABLE', 422],
    ['VALIDATION_FAILED', 400],
    ['NOT_FOUND', 404],
  ] as const)('refused %s → error with that code', (code, status) => {
    const out = classifyCase(item(), { kind: 'refused', error: new AppError(status, code, 'refusal text') }, 7);
    expect(out).toMatchObject({ verdict: 'error', errorCode: code, message: 'refusal text', durationMs: 7, assertionResults: [] });
    expect(out.evidence).toBeUndefined();
  });
  it('UNSUPPORTED_SERIALIZATION → skipped unsupported-serialization', () => {
    const out = classifyCase(item(), { kind: 'refused', error: new AppError(400, 'UNSUPPORTED_SERIALIZATION', 'Parameter x uses an unsupported serialization') }, 7);
    expect(out).toMatchObject({ verdict: 'skipped', skipReason: 'unsupported-serialization', message: 'Parameter x uses an unsupported serialization' });
  });
  it('non-AppError → error INTERNAL_ERROR with a generic message', () => {
    const out = classifyCase(item(), { kind: 'refused', error: new Error('boom with details') }, 7);
    expect(out).toMatchObject({ verdict: 'error', errorCode: 'INTERNAL_ERROR', message: 'Unexpected runner error' });
    expect(JSON.stringify(out)).not.toContain('boom');
  });
  it('timed-out → error RUN_TIMEOUT', () => {
    const out = classifyCase(item(), { kind: 'timed-out' }, 60_000);
    expect(out).toMatchObject({ verdict: 'error', errorCode: 'RUN_TIMEOUT', message: 'Run timeout (60000 ms) reached while this case was running', durationMs: 60_000 });
  });
  it.each(['not-reviewed', 'no-assertions', 'run-timeout'] as const)('not-run %s → skipped with 0 ms', (reason) => {
    const out = classifyCase(item(), { kind: 'not-run', reason }, 55);
    expect(out).toMatchObject({ verdict: 'skipped', skipReason: reason, durationMs: 0, assertionResults: [] });
    expect(out.message).toEqual(expect.any(String));
  });
  it('keeps the reviewed and intentionalFailure flags', () => {
    const out = classifyCase(item({ reviewed: true, intentionalFailure: true }), result(response()), 1);
    expect(out).toMatchObject({ reviewed: true, intentionalFailure: true });
  });
  it('flags a blocked redirect in the evidence and classifies by the literal status', () => {
    const out = classifyCase(item({ testCase: testCase({ assertions: [{ type: 'status', expected: 302 }] }) }), result(response({ statusCode: 302, redirectBlocked: { location: '/x' } })), 1);
    expect(out.verdict).toBe('passed');
    expect(out.evidence?.redirectBlocked).toBe(true);
  });
  it('evidence never contains body values, Authorization or Set-Cookie', () => {
    const canary = ['can', 'ary-', '9f3'].join('');
    const out = classifyCase(
      item(),
      result(
        response({
          body: { kind: 'json', value: { name: canary } },
          statusText: canary,
          safeHeaders: { 'content-type': 'application/json', authorization: canary, 'set-cookie': canary, 'x-request-id': 'req-1' },
          request: { ...resolved, headers: { 'x-trace': canary }, body: { echo: canary } },
        }),
      ),
      1,
    );
    expect(JSON.stringify(out)).not.toContain(canary);
    expect(out.evidence?.safeHeaders).toEqual({ 'content-type': 'application/json', 'x-request-id': 'req-1' });
    const text = classifyCase(item(), result(response({ contentType: 'text/plain', body: { kind: 'text', value: canary } })), 1);
    expect(JSON.stringify(text)).not.toContain(canary);
    expect(text.evidence?.bodyKind).toBe('text');
  });
  it('json-equals failure message does not echo the response value', () => {
    const canary = ['can', 'ary-', '77b'].join('');
    const out = classifyCase(
      item({ testCase: testCase({ assertions: [{ type: 'json-equals', path: '/0/name', expected: 'other' }] }) }),
      result(response({ body: { kind: 'json', value: [{ name: canary }] } })),
      1,
    );
    expect(out.verdict).toBe('failed');
    expect(JSON.stringify(out)).not.toContain(canary);
  });
});

describe('classifyCase: blocked', () => {
  const snapshot = {
    ref: { id: 'tcr_0123456789abcdef', revision: 2 },
    name: 'n',
    origin: 'manual' as const,
    category: 'positive' as const,
    operationId: 'listStations',
    method: 'GET' as const,
    path: '/stations',
    reviewStatus: 'approved' as const,
    authIntent: 'none' as const,
    credentialRef: null,
    request: { pathParams: {}, queryParams: {}, headers: {} },
    assertions: [],
    capturedAt: '2026-12-16T10:00:00.000Z',
  };
  it('blocked outcome -> skipped/blocked with reasons', () => {
    const r = classifyCase(item({ snapshot }), { kind: 'blocked', reasons: [{ reason: 'not-approved', message: 'The case has not been approved' }, { reason: 'no-assertions', message: 'none' }] }, 5);
    expect(r).toMatchObject({
      verdict: 'skipped',
      skipReason: 'blocked',
      message: 'Blocked: The case has not been approved',
      durationMs: 0,
      assertionResults: [],
      caseRef: { id: 'tcr_0123456789abcdef', revision: 2 },
      origin: 'manual',
      stateChanging: false,
    });
    expect(r.blockReasons?.map((b) => b.reason)).toEqual(['not-approved', 'no-assertions']);
  });
  it('AppError with reason -> blocked, keeps errorCode', () => {
    const r = classifyCase(item(), { kind: 'refused', error: new AppError(401, 'CREDENTIAL_UNAVAILABLE', 'Credential expired', undefined, 'credential-expired') }, 5);
    expect(r).toMatchObject({ verdict: 'skipped', skipReason: 'blocked', errorCode: 'CREDENTIAL_UNAVAILABLE', durationMs: 0, origin: 'legacy' });
    expect(r.blockReasons).toEqual([{ reason: 'credential-expired', message: 'Credential expired' }]);
  });
  it('AppError without reason stays an error row', () => {
    const r = classifyCase(item(), { kind: 'refused', error: new AppError(400, 'VALIDATION_FAILED', 'bad') }, 5);
    expect(r).toMatchObject({ verdict: 'error', errorCode: 'VALIDATION_FAILED' });
    expect(r.skipReason).toBeUndefined();
  });
});

