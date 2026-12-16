import type { ApiCollection, ApiOperation, TargetConfig } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../http/errors.js';
import { buildTargetUrl, checkRequestShape } from './request-plan.js';

const env: TargetConfig = {
  id: 'e1',
  label: 'E1',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET', 'POST'],
  allowPrivateNetwork: true,
};
const other: TargetConfig = { ...env, id: 'e2' };
const op = (over: Partial<ApiOperation> = {}): ApiOperation => ({
  id: 'op',
  method: 'GET',
  path: '/items/{id}',
  tags: [],
  deprecated: false,
  security: [],
  requiresAuth: false,
  securitySource: 'none',
  authOptional: false,
  parameters: [],
  responses: {},
  ...over,
});
const collection = { securitySchemes: [] } as unknown as ApiCollection;
const request = (over: Partial<{ pathParams: Record<string, string>; queryParams: Record<string, string>; headers: Record<string, string>; body: unknown }> = {}) => ({
  pathParams: {},
  queryParams: {},
  headers: {},
  ...over,
});
const catchError = (fn: () => unknown): AppError => {
  try {
    fn();
  } catch (e) {
    return e as AppError;
  }
  throw new Error('did not throw');
};

describe('buildTargetUrl', () => {
  it('encodes path values', () => {
    const url = buildTargetUrl({ operation: op(), environment: env, pathParams: { id: 'a b/c?d' }, queryParams: {}, registry: [env] });
    expect(url.pathname + url.search).toBe('/items/a%20b%2Fc%3Fd');
  });
  it('sorts query keys and form-encodes values', () => {
    const url = buildTargetUrl({ operation: op({ path: '/x' }), environment: env, pathParams: {}, queryParams: { b: '~', a: 'a b' }, registry: [env] });
    expect(url.search).toBe('?a=a+b&b=%7E');
  });
  it.each(['', '.', '..'])('refuses path value %j', (value) => {
    const err = catchError(() => buildTargetUrl({ operation: op(), environment: env, pathParams: { id: value }, queryParams: {}, registry: [env] }));
    expect(err).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
  });
  it('a registry/environment mismatch is 403 DESTINATION_DENIED', () => {
    const err = catchError(() => buildTargetUrl({ operation: op({ path: '/x' }), environment: other, pathParams: {}, queryParams: {}, registry: [env] }));
    expect(err).toMatchObject({ status: 403, code: 'DESTINATION_DENIED' });
  });
});

describe('checkRequestShape', () => {
  it('refuses a protected header and an unknown query key', () => {
    expect(catchError(() => checkRequestShape({ collection, operation: op(), request: request({ headers: { Authorization: 'x' } }) }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const err = catchError(() => checkRequestShape({ collection, operation: op({ path: '/x' }), request: request({ queryParams: { nope: '1' } }) }));
    expect(err).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'queryParams.nope', message: 'Unknown parameter' }] });
  });
  it('lowercases header names and serializes a JSON body', () => {
    const operation = op({ method: 'POST', path: '/x', requestSchema: { required: false, content: { 'application/json': {} } } });
    expect(checkRequestShape({ collection, operation, request: request({ headers: { 'X-A': '1' }, body: { a: 1 } }) })).toEqual({ headers: { 'x-a': '1' }, bodyJson: '{"a":1}' });
  });
  it('refuses a body on an operation without JSON media', () => {
    expect(catchError(() => checkRequestShape({ collection, operation: op({ path: '/x' }), request: request({ body: {} }) })).message).toBe('This operation does not accept a request body');
  });
});
