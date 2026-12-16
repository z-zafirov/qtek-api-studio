import type { ApiCollection, ApiOperation, ParameterDefinition, TargetConfig, TestCaseDraft, TestCaseIssueCode } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { validateTestCaseDefinition } from './validate.js';

const env: TargetConfig = {
  id: 'env1',
  label: 'Env',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET', 'POST'],
  allowPrivateNetwork: true,
};
const param = (name: string, location: ParameterDefinition['in'], extra: Partial<ParameterDefinition> = {}): ParameterDefinition => ({
  name,
  in: location,
  required: false,
  deprecated: false,
  serialization: { style: 'form', explode: true, supported: true },
  ...extra,
});
const operation = (extra: Partial<ApiOperation> = {}): ApiOperation => ({
  id: 'op',
  method: 'POST',
  path: '/things/{id}',
  tags: [],
  deprecated: false,
  security: [],
  requiresAuth: false,
  securitySource: 'none',
  authOptional: false,
  parameters: [param('id', 'path', { required: true }), param('limit', 'query', { schema: { type: 'integer', minimum: 1, maximum: 10 } }), param('q', 'query', { required: true })],
  requestSchema: { required: false, content: { 'application/json': {} } },
  responses: { '200': { statusCode: '200', content: {} } },
  ...extra,
});
const collection = (op: ApiOperation = operation(), schemes: ApiCollection['securitySchemes'] = []): ApiCollection => ({
  id: 'col',
  name: 'col',
  openapiVersion: '3.1.0',
  provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
  securitySchemes: schemes,
  operations: [op],
}) as unknown as ApiCollection;
type Draft = Pick<TestCaseDraft, 'request' | 'authIntent' | 'preconditions' | 'assertions'>;
const draft = (over: Partial<Draft> = {}, request: Partial<Draft['request']> = {}): Draft => ({
  request: { environmentId: 'env1', pathParams: { id: '1' }, queryParams: { q: 'x' }, headers: {}, ...request },
  authIntent: 'none',
  preconditions: [],
  assertions: [{ type: 'status', expected: 200 }],
  ...over,
});
const run = (d: Draft, c: ApiCollection | undefined = collection(), opts: { registry?: TargetConfig[]; known?: boolean } = {}) =>
  validateTestCaseDefinition({ collection: c, operationId: 'op', draft: d, registry: opts.registry ?? [env], isKnownCredentialRef: () => opts.known ?? true });
const has = (r: ReturnType<typeof run>, code: TestCaseIssueCode, severity?: string): boolean =>
  r.issues.some((i) => i.code === code && (severity === undefined || i.severity === severity));

describe('validateTestCaseDefinition', () => {
  it('accepts a clean definition', () => {
    expect(run(draft())).toEqual({ valid: true, draft: false, issues: [] });
  });

  describe('bounds and totality', () => {
    it('reports an over-deep body and assertion instead of throwing', () => {
      const deep = JSON.parse('['.repeat(40000) + ']'.repeat(40000)) as unknown;
      const body = run(draft({}, { body: deep }));
      expect(body.valid).toBe(false);
      expect(has(body, 'body-too-large', 'error')).toBe(true);
      const schema = run(draft({ assertions: [{ type: 'schema', schema: { type: 'array', items: deep } }] }));
      expect(has(schema, 'invalid-assertion', 'error')).toBe(true);
    });
    it('flags a request that targets another operation', () => {
      expect(has(run(draft({}, { operationId: 'other' } as Partial<Draft['request']>)), 'operation-mismatch', 'error')).toBe(true);
    });
    it('keeps the refusing issue when the list is capped', () => {
      const queryParams = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, 'x']));
      const r = run(draft({}, { queryParams, headers: { Authorization: 'x' } }));
      expect(r.valid).toBe(false);
      expect(r.issues[0]?.severity).not.toBe('intentional-invalid');
      expect(r.issues.some((i) => i.severity === 'error' || i.severity === 'unsafe')).toBe(true);
    });
    it('rejects bad pointer escapes and secrets nested in the body', () => {
      expect(has(run(draft({ assertions: [{ type: 'json-exists', path: '/a~2' }] })), 'invalid-assertion')).toBe(true);
      const secret = ['pass', 'word'].join('');
      expect(has(run(draft({}, { body: { user: { [secret]: 'hunter2hunter2' } } })), 'secret-value', 'unsafe')).toBe(true);
    });
  });

  describe('error', () => {
    it('unknown operation / collection', () => {
      expect(has(validateTestCaseDefinition({ collection: undefined, operationId: 'op', draft: draft(), registry: [env], isKnownCredentialRef: () => true }), 'unknown-operation', 'error')).toBe(true);
      const r = validateTestCaseDefinition({ collection: collection(), operationId: 'nope', draft: draft(), registry: [env], isKnownCredentialRef: () => true });
      expect(r.valid).toBe(false);
      expect(has(r, 'unknown-operation')).toBe(true);
    });
    it('unknown environment', () => {
      const r = run(draft(), collection(), { registry: [] });
      expect(has(r, 'unknown-environment', 'error')).toBe(true);
      expect(r.valid).toBe(false);
    });
    it('unknown parameter', () => {
      expect(has(run(draft({}, { queryParams: { q: 'x', zzz: '1' } })), 'unknown-parameter', 'error')).toBe(true);
      expect(has(run(draft({}, { pathParams: { id: '1', zzz: '1' } })), 'unknown-parameter')).toBe(true);
    });
    it('unsupported serialization', () => {
      const op = operation({ parameters: [param('id', 'path', { required: true }), param('q', 'query', { serialization: { style: 'deepObject', explode: true, supported: false } })] });
      expect(has(run(draft(), collection(op)), 'unsupported-serialization', 'error')).toBe(true);
    });
    it('invalid header', () => {
      expect(has(run(draft({}, { headers: { 'bad name': 'v' } })), 'invalid-header', 'error')).toBe(true);
      expect(has(run(draft({}, { headers: { 'x-a': 'a\r\nb' } })), 'invalid-header', 'error')).toBe(true);
    });
    it('body not accepted / too large', () => {
      const noBody = collection(operation({ requestSchema: undefined }));
      expect(has(run(draft({}, { body: { a: 1 } }), noBody), 'body-not-accepted', 'error')).toBe(true);
      expect(has(run(draft({}, { body: { a: 'x'.repeat(70000) } })), 'body-too-large', 'error')).toBe(true);
    });
    it('invalid assertion', () => {
      for (const a of [
        { type: 'status', expected: 99 },
        { type: 'json-exists', path: 'a/b' },
        { type: 'json-equals', path: '/a', expected: 'x'.repeat(5000) },
      ] as Draft['assertions']) {
        expect(has(run(draft({ assertions: [a] })), 'invalid-assertion', 'error')).toBe(true);
      }
      expect(has(run(draft({ assertions: [{ type: 'json-exists', path: '' }, { type: 'status', expected: 599 }] })), 'invalid-assertion')).toBe(false);
    });
    it('schema not assertable', () => {
      expect(has(run(draft({ assertions: [{ type: 'schema', schema: {} }] })), 'schema-not-assertable', 'error')).toBe(true);
      expect(has(run(draft({ assertions: [{ type: 'schema', schema: { type: 'object', required: ['a'] } }] })), 'schema-not-assertable')).toBe(false);
    });
  });

  describe('unsafe', () => {
    it('server-managed header', () => {
      const c = collection(operation(), [{ name: 'k', type: 'apiKey', in: 'header', paramName: 'X-Api-Thing' }] as unknown as ApiCollection['securitySchemes']);
      for (const h of ['Authorization', 'cookie', 'x-api-thing']) {
        const r = run(draft({}, { headers: { [h]: 'v' } }), c);
        expect(has(r, 'server-managed-header', 'unsafe')).toBe(true);
        expect(r.valid).toBe(false);
      }
    });
    it('credential in request (apiKey query)', () => {
      const c = collection(operation(), [{ name: 'k', type: 'apiKey', in: 'query', paramName: 'key' }] as unknown as ApiCollection['securitySchemes']);
      expect(has(run(draft({}, { queryParams: { q: 'x', key: 'v' } }), c), 'credential-in-request', 'unsafe')).toBe(true);
    });
    it('secret value in a body key; placeholder allowed', () => {
      expect(has(run(draft({}, { body: { ['pass' + 'word']: 'hunter' + '2hunter2' } })), 'secret-value', 'unsafe')).toBe(true);
      expect(has(run(draft({}, { body: { ['pass' + 'word']: '{{' + 'password}}' } })), 'secret-value')).toBe(false);
      expect(has(run(draft({}, { headers: { token: 'abc' } })), 'secret-value', 'unsafe')).toBe(true);
    });
    it('credential ref with no auth intent / invalid ref', () => {
      for (const authIntent of ['none', 'synthetic-invalid'] as const) {
        expect(has(run(draft({ authIntent }, { credentialRef: 'ref1' })), 'credential-with-no-auth-intent', 'unsafe')).toBe(true);
      }
      expect(has(run(draft({ authIntent: 'configured' }, { credentialRef: '-bad ref' })), 'invalid-credential-ref', 'unsafe')).toBe(true);
    });
  });

  describe('intentional-invalid', () => {
    it('missing required query and out-of-range value stay valid', () => {
      const r = run(draft({}, { queryParams: { limit: '99' } }));
      expect(r.valid).toBe(true);
      expect(r.draft).toBe(false);
      expect(has(r, 'missing-required', 'intentional-invalid')).toBe(true);
      expect(has(r, 'violates-constraint', 'intentional-invalid')).toBe(true);
    });
    it('missing required body is intentional-invalid', () => {
      const c = collection(operation({ requestSchema: { required: true, content: { 'application/json': {} } } }));
      expect(has(run(draft(), c), 'missing-required', 'intentional-invalid')).toBe(true);
    });
  });

  describe('prerequisite', () => {
    const isDraft = (r: ReturnType<typeof run>, code: TestCaseIssueCode) => {
      expect(has(r, code, 'prerequisite')).toBe(true);
      expect(r.draft).toBe(true);
      expect(r.valid).toBe(true);
    };
    it('unresolved variable', () => {
      isDraft(run(draft({}, { queryParams: { q: '{{who}}' } })), 'unresolved-variable');
      isDraft(run(draft({}, { body: { a: '{{who}}' } })), 'unresolved-variable');
    });
    it('empty path value / missing path param', () => {
      isDraft(run(draft({}, { pathParams: { id: '' } })), 'empty-path-value');
      isDraft(run(draft({}, { pathParams: {} })), 'empty-path-value');
    });
    it('unsatisfied precondition', () => {
      isDraft(run(draft({ preconditions: [{ id: 'p1', kind: 'data', description: 'd', satisfied: false }] })), 'precondition-unsatisfied');
    });
    it('credential ref missing / unknown', () => {
      const c = collection(operation({ requiresAuth: true }));
      isDraft(run(draft({ authIntent: 'configured' }), c), 'credential-ref-missing');
      isDraft(run(draft({ authIntent: 'configured' }, { credentialRef: 'ref1' }), c, { known: false }), 'credential-ref-unknown');
    });
    it('environment disabled or without origin', () => {
      isDraft(run(draft(), collection(), { registry: [{ ...env, status: 'disabled' }] }), 'environment-disabled');
      isDraft(run(draft(), collection(), { registry: [{ ...env, origin: undefined }] }), 'environment-disabled');
    });
    it('no assertions', () => {
      isDraft(run(draft({ assertions: [] })), 'no-assertions');
    });
  });

  it('caps issues at 50', () => {
    const headers = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`bad name ${i}`, 'v']));
    const queryParams = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`u${i}`, 'v']));
    expect(run(draft({}, { headers, queryParams })).issues).toHaveLength(50);
  });
});
