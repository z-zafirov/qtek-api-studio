import type { ApiCollection, ApiOperation, AuthorizationRule, CredentialProfileSummary, HttpMethod, TargetConfig } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import type { AuthManager, ResolveResult } from './auth-manager.js';
import { createAuthorizationPolicy } from './authorization-policy.js';
import { checkOperationAuth } from './operation-auth.js';

const API = { title: 'Demo', version: '1' };
const ENV: TargetConfig = {
  id: 'env-a',
  label: 'Env A',
  status: 'enabled',
  verification: 'synthetic-fallback',
  origin: 'http://127.0.0.1:4010',
  allowedMethods: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'],
};

const profiles: CredentialProfileSummary[] = [
  { id: 'prof-a', label: 'A', kind: 'static-bearer', scheme: 'bearer', environmentId: 'env-a' },
  { id: 'prof-b', label: 'B', kind: 'static-bearer', scheme: 'bearer', environmentId: 'env-a' },
  { id: 'prof-basic', label: 'Basic', kind: 'basic', scheme: 'basic', environmentId: 'env-a' },
];

const collection: ApiCollection = {
  id: 'c1',
  title: API.title,
  version: API.version,
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-01-01T00:00:00.000Z' },
  declaredServers: [],
  tags: [],
  securitySchemes: [
    { name: 'bearerAuth', type: 'http', scheme: 'bearer' },
    { name: 'basicAuth', type: 'http', scheme: 'basic' },
    { name: 'keyAuth', type: 'apiKey', in: 'header', paramName: 'X-Key' },
  ],
  globalSecurity: [],
  operations: [],
};

type Alt = string[];
function op(method: HttpMethod, path: string, alts: Alt[] | 'none', optional = false): ApiOperation {
  const security = alts === 'none' ? [] : alts.map((names) => ({ schemes: names.map((name) => ({ name, scopes: [] })) }));
  return {
    id: `${method.toLowerCase()}-op`,
    method,
    path,
    tags: [],
    deprecated: false,
    security,
    requiresAuth: security.some((s) => s.schemes.length > 0) && !optional,
    securitySource: alts === 'none' ? 'none' : 'operation',
    authOptional: optional,
    parameters: [],
    responses: {},
  };
}

const rule = (over: Partial<AuthorizationRule> & Pick<AuthorizationRule, 'operations' | 'credentialRefs'>): AuthorizationRule => ({
  id: 'rule-1',
  environmentId: 'env-a',
  api: API,
  note: 'test',
  ...over,
});

const okResolve = (scheme: 'bearer' | 'basic'): ResolveResult => ({ ok: true, scheme, headerValue: 'X', secrets: [] });
function auth(over: Partial<Pick<AuthManager, 'resolve' | 'isTokenOperation'>> = {}): Pick<AuthManager, 'resolve' | 'isTokenOperation' | 'profiles'> {
  return {
    profiles: () => profiles,
    isTokenOperation: () => false,
    resolve: (_ref, b) => okResolve(b.scheme),
    ...over,
  };
}

const run = (
  operation: ApiOperation,
  input: Partial<Parameters<typeof checkOperationAuth>[0]> = {},
  rules: AuthorizationRule[] = [],
  a = auth(),
) => checkOperationAuth({ collection, operation, environment: ENV, ...input }, { policy: createAuthorizationPolicy(rules), auth: a });
const reasons = (r: ReturnType<typeof run>): string[] => r.blocked.map((b) => b.reason);

describe('checkOperationAuth', () => {
  it('public GET needs no rule (backward compatible)', () => {
    const r = run(op('GET', '/things', 'none'));
    expect(r.blocked).toEqual([]);
    expect(r.authorized).toBe(true);
    expect(r.needsConfirmation).toBe(false);
    expect(r.plan).toEqual({ kind: 'anonymous' });
  });

  it('authenticated GET without rule is blocked: authentication grants nothing', () => {
    const o = op('GET', '/me', [['bearerAuth']]);
    const r = run(o, { credentialRef: 'prof-a' });
    expect(reasons(r)).toEqual(['no-authorization-rule']);
    expect(r.authorized).toBe(false);
    const allowed = run(o, { credentialRef: 'prof-a' }, [rule({ operations: [{ method: 'GET', path: '/me' }], credentialRefs: ['prof-a'] })]);
    expect(allowed.blocked).toEqual([]);
    expect(allowed.plan).toEqual({ kind: 'credential', ref: 'prof-a', scheme: 'bearer' });
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)('POST/PUT/PATCH/DELETE each require a rule and confirmation: %s', (method) => {
    const o = op(method, '/things', 'none');
    const bare = run(o);
    expect(reasons(bare)).toEqual(['no-authorization-rule', 'confirmation-required']);
    expect(bare.stateChanging).toBe(true);
    expect(bare.needsConfirmation).toBe(true);
    const rules = [rule({ operations: [{ method, path: '/things' }], credentialRefs: ['anonymous'] })];
    expect(reasons(run(o, {}, rules))).toEqual(['confirmation-required']);
    expect(run(o, { confirmStateChange: true }, rules).blocked).toEqual([]);
  });

  it('rule for profile A does not authorize profile B', () => {
    const o = op('GET', '/me', [['bearerAuth']]);
    const rules = [rule({ operations: [{ method: 'GET', path: '/me' }], credentialRefs: ['prof-a'] })];
    expect(run(o, { credentialRef: 'prof-a' }, rules).blocked).toEqual([]);
    const r = run(o, { credentialRef: 'prof-b' }, rules);
    expect(reasons(r)).toEqual(['profile-not-permitted']);
    expect(r.authorized).toBe(false);
  });

  it('OR picks the alternative matching the profile; AND of two schemes is unsupported', () => {
    const rules = [
      rule({ operations: [{ method: 'GET', path: '/x' }], credentialRefs: ['prof-a', 'prof-basic'] }),
    ];
    const or = op('GET', '/x', [['keyAuth'], ['basicAuth'], ['bearerAuth']]);
    expect(run(or, { credentialRef: 'prof-a' }, rules).plan).toEqual({ kind: 'credential', ref: 'prof-a', scheme: 'bearer' });
    expect(run(or, { credentialRef: 'prof-basic' }, rules).plan).toEqual({ kind: 'credential', ref: 'prof-basic', scheme: 'basic' });
    const and = op('GET', '/x', [['bearerAuth', 'basicAuth']]);
    expect(reasons(run(and, { credentialRef: 'prof-a' }, rules))).toContain('unsupported-scheme');
    const apiKey = op('GET', '/x', [['keyAuth']]);
    expect(reasons(run(apiKey, { credentialRef: 'prof-a' }, rules))).toContain('unsupported-scheme');
    const undeclared = op('GET', '/x', [['ghost']]);
    expect(reasons(run(undeclared, { credentialRef: 'prof-a' }, rules))).toContain('unsupported-scheme');
  });

  it('optional {} sends anonymous when no profile matches', () => {
    const o = op('GET', '/opt', [['keyAuth'], []], true);
    const r = run(o, { credentialRef: 'prof-a' });
    expect(r.plan).toEqual({ kind: 'anonymous' });
    expect(r.blocked).toEqual([]);
    expect(r.authOptional).toBe(true);
  });

  it('explicit anonymous op never gets the credential even when a ref is passed', () => {
    const r = run(op('GET', '/pub', 'none'), { credentialRef: 'prof-a' });
    expect(r.plan).toEqual({ kind: 'anonymous' });
    expect(r.blocked).toEqual([]);
  });

  it('intent none never injects on a protected op', () => {
    const r = run(op('GET', '/me', [['bearerAuth']]), { credentialRef: 'prof-a', authIntent: 'none' });
    expect(r.plan).toEqual({ kind: 'anonymous' });
    expect(r.blocked).toEqual([]);
    expect(r.authIntent).toBe('none');
  });

  it('synthetic-invalid uses no real secret', () => {
    let resolved = 0;
    const a = auth({ resolve: (_r, b) => { resolved += 1; return okResolve(b.scheme); } });
    const r = run(op('GET', '/me', [['keyAuth'], ['basicAuth']]), { credentialRef: 'prof-a', authIntent: 'synthetic-invalid' }, [], a);
    expect(r.plan).toEqual({ kind: 'synthetic-invalid', scheme: 'basic' });
    expect(resolved).toBe(0);
    expect(r.blocked).toEqual([]);
    const none = run(op('GET', '/me', [['keyAuth']]), { authIntent: 'synthetic-invalid' });
    expect(reasons(none)).toEqual(['unsupported-scheme']);
  });

  it('unresolved {{var}} blocks', () => {
    const o = op('GET', '/things/{id}', 'none');
    expect(reasons(run(o, { pathParams: { id: '{{createdId}}' } }))).toEqual(['unresolved-precondition']);
    expect(reasons(run(o, { queryParams: { q: '{{x}}' } }))).toEqual(['unresolved-precondition']);
    expect(reasons(run(o, { headers: { 'X-A': '{{x}}' } }))).toEqual(['unresolved-precondition']);
    expect(run(o, { pathParams: { id: 'abc{{x}}' } }).blocked).toEqual([]);
  });

  it('non-prefixed resource id blocks', () => {
    const o = op('DELETE', '/things/{id}', 'none');
    const rules = [
      rule({
        operations: [{ method: 'DELETE', path: '/things/{id}' }],
        credentialRefs: ['anonymous'],
        resourceScope: { pathParam: 'id', idPrefix: 'qtek-' },
      }),
    ];
    expect(reasons(run(o, { pathParams: { id: '42' }, confirmStateChange: true }, rules))).toEqual(['resource-not-test-owned']);
    expect(run(o, { pathParams: { id: '42' }, confirmStateChange: true }, rules).authorized).toBe(false);
    expect(run(o, { pathParams: { id: 'qtek-42' }, confirmStateChange: true }, rules).blocked).toEqual([]);
  });

  it('token operation is reserved', () => {
    const a = auth({ isTokenOperation: (_e, _api, m, p) => m === 'POST' && p === '/token' });
    expect(reasons(run(op('POST', '/token', 'none'), { confirmStateChange: true }, [rule({ operations: [{ method: 'POST', path: '/token' }], credentialRefs: ['anonymous'] })], a))).toEqual([
      'token-operation-reserved',
    ]);
  });

  it('returns every reason, not just the first', () => {
    const o = op('POST', '/things/{id}', [['bearerAuth']]);
    const r = run(o, { environment: { ...ENV, allowedMethods: ['GET'] }, pathParams: { id: '{{x}}' } });
    expect(reasons(r)).toEqual(['method-not-allowed', 'unresolved-precondition', 'credential-missing', 'no-authorization-rule', 'confirmation-required']);
    expect(reasons(run(o, { environment: undefined }))).toContain('environment-unknown');
    expect(reasons(run(o, { environment: { ...ENV, status: 'disabled' } }))).toContain('environment-disabled');
  });

  it('surfaces resolve failures as block reasons', () => {
    const a = auth({ resolve: () => ({ ok: false, reason: 'not-authenticated', message: 'Authenticate first' }) });
    const r = run(op('GET', '/me', [['bearerAuth']]), { credentialRef: 'prof-a' }, [], a);
    expect(reasons(r)).toContain('not-authenticated');
    expect(r.authenticated).toBe(false);
  });

  it('preflight looks the rule up by the requested ref even when the credential does not resolve', () => {
    const a = auth({ resolve: () => ({ ok: false, reason: 'not-authenticated', message: 'Authenticate first' }) });
    const permitting = rule({ operations: [{ method: 'GET', path: '/me' }, { method: 'POST', path: '/things' }], credentialRefs: ['prof-a'] });
    const read = run(op('GET', '/me', [['bearerAuth']]), { credentialRef: 'prof-a' }, [permitting], a);
    expect(reasons(read)).toEqual(['not-authenticated']);
    expect(read.authorized).toBe(true);
    const write = run(op('POST', '/things', [['bearerAuth']]), { credentialRef: 'prof-a', confirmStateChange: true }, [permitting], a);
    expect(reasons(write)).toEqual(['not-authenticated']);
    expect(write.authorized).toBe(true);
    const noRule = run(op('GET', '/me', [['bearerAuth']]), { credentialRef: 'prof-a' }, [], a);
    expect(reasons(noRule)).toEqual(['not-authenticated', 'no-authorization-rule']);
    expect(noRule.authorized).toBe(false);
  });
});
