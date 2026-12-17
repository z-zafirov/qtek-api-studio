import type {
  ApiCollection,
  ApiOperation,
  AuthorizationRule,
  CredentialProfileSummary,
  HttpMethod,
  StoredTestCase,
  TargetConfig,
} from '@studio/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { AuthManager, ResolveResult } from '../security/auth-manager.js';
import { createAuthorizationPolicy } from '../security/authorization-policy.js';
import { evaluateEligibility, isStateChanging } from './eligibility.js';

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
];

function op(id: string, method: HttpMethod, path: string, secured = false): ApiOperation {
  const security = secured ? [{ schemes: [{ name: 'bearerAuth', scopes: [] }] }] : [];
  return {
    id,
    method,
    path,
    tags: [],
    deprecated: false,
    security,
    requiresAuth: secured,
    securitySource: secured ? 'operation' : 'none',
    authOptional: false,
    parameters: [],
    responses: {},
  };
}

const collection: ApiCollection = {
  id: 'c1',
  title: API.title,
  version: API.version,
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-01-01T00:00:00.000Z' },
  declaredServers: [],
  tags: [],
  securitySchemes: [{ name: 'bearerAuth', type: 'http', scheme: 'bearer' }],
  globalSecurity: [],
  operations: [
    op('list', 'GET', '/things'),
    op('me', 'GET', '/me', true),
    op('create', 'POST', '/things'),
    op('remove', 'DELETE', '/things/{id}'),
  ],
};

const rule = (operations: AuthorizationRule['operations'], credentialRefs: string[], resourceScope?: AuthorizationRule['resourceScope']): AuthorizationRule => ({
  id: 'rule-1',
  environmentId: 'env-a',
  api: API,
  note: 'test',
  operations,
  credentialRefs,
  ...(resourceScope === undefined ? {} : { resourceScope }),
});

function fakeAuth(resolve?: (...a: Parameters<AuthManager['resolve']>) => ResolveResult): Pick<AuthManager, 'resolve' | 'isTokenOperation' | 'profiles'> {
  return {
    profiles: () => profiles,
    isTokenOperation: () => false,
    resolve: resolve ?? ((_r, b) => ({ ok: true, scheme: b.scheme, headerValue: 'X', secrets: [] })),
  };
}

function stored(over: Partial<StoredTestCase> = {}, request: Partial<StoredTestCase['request']> = {}): StoredTestCase {
  return {
    id: 'tcr_0123456789abcdef',
    operationId: 'list',
    category: 'positive',
    request: { operationId: 'list', environmentId: 'env-a', pathParams: {}, queryParams: {}, headers: {}, ...request },
    assertions: [{ type: 'status', expected: 200 }],
    requiresReview: true,
    rationale: '',
    collectionId: 'c1',
    name: 'case',
    description: '',
    notes: '',
    origin: 'manual',
    generation: null,
    duplicatedFrom: null,
    authIntent: 'configured',
    preconditions: [],
    reviewStatus: 'approved',
    revision: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    approvedAt: null,
    approvedRevision: null,
    modified: false,
    hasGeneratedBaseline: false,
    validation: { valid: true, draft: false, issues: [] },
    ...over,
  };
}

const evaluate = (
  testCase: StoredTestCase,
  o: { rules?: AuthorizationRule[]; auth?: ReturnType<typeof fakeAuth>; confirmed?: boolean; environmentId?: string } = {},
) =>
  evaluateEligibility(
    { testCase, collection, environmentId: o.environmentId ?? 'env-a', registry: [ENV], ...(o.confirmed === undefined ? {} : { confirmed: o.confirmed }) },
    { policy: createAuthorizationPolicy(o.rules ?? []), auth: o.auth ?? fakeAuth() },
  );
const reasonsOf = (e: ReturnType<typeof evaluate>): string[] => e.reasons.map((r) => r.reason);

describe('isStateChanging', () => {
  it('is false only for GET, HEAD, OPTIONS', () => {
    expect((['GET', 'HEAD', 'OPTIONS'] as const).map(isStateChanging)).toEqual([false, false, false]);
    expect((['POST', 'PUT', 'PATCH', 'DELETE'] as const).map(isStateChanging)).toEqual([true, true, true, true]);
  });
});

describe('evaluateEligibility', () => {
  it('approved public GET is executable', () => {
    const e = evaluate(stored());
    expect(e.executable).toBe(true);
    expect(e.reasons).toEqual([]);
    expect(e.buckets).toEqual([]);
    expect(e.ref).toEqual({ id: 'tcr_0123456789abcdef', revision: 1 });
    expect(e.stateChanging).toBe(false);
    expect(e.needsConfirmation).toBe(false);
  });

  it('review-required and no-assertions land in review-required bucket', () => {
    const e = evaluate(stored({ reviewStatus: 'review-required', assertions: [] }));
    expect(reasonsOf(e)).toEqual(['not-approved', 'no-assertions']);
    expect(e.buckets).toEqual(['review-required']);
    expect(e.executable).toBe(false);
  });

  it('not-required review status passes', () => {
    expect(evaluate(stored({ reviewStatus: 'not-required' })).executable).toBe(true);
  });

  it('draft lands in unresolved-precondition with the first prerequisite message', () => {
    const e = evaluate(
      stored({
        validation: {
          valid: true,
          draft: true,
          issues: [{ severity: 'prerequisite', code: 'unresolved-variable', path: 'request.pathParams.id', message: 'id is unresolved' }],
        },
      }),
    );
    expect(e.reasons).toEqual([{ reason: 'prerequisite-unresolved', message: 'id is unresolved' }]);
    expect(e.buckets).toEqual(['unresolved-precondition']);
  });

  it('invalid definition and missing operation land in invalid', () => {
    const e = evaluate(stored({ operationId: 'ghost', validation: { valid: false, draft: false, issues: [] } }));
    expect(reasonsOf(e)).toEqual(['operation-missing', 'definition-invalid']);
    expect(e.buckets).toEqual(['invalid']);
    expect(e.stateChanging).toBe(false);
  });

  it('missing credential is auth-blocked', () => {
    const e = evaluate(stored({ operationId: 'me' }, { operationId: 'me' }));
    expect(reasonsOf(e)).toContain('credential-missing');
    expect(e.buckets).toContain('auth-blocked');
    expect(e.requiresAuth).toBe(true);
  });

  it('expired token is auth-blocked credential-expired', () => {
    const auth = fakeAuth(() => ({ ok: false, reason: 'credential-expired', message: 'Token expired' }));
    const rules = [rule([{ method: 'GET', path: '/me' }], ['prof-a'])];
    const e = evaluate(stored({ operationId: 'me' }, { operationId: 'me', credentialRef: 'prof-a' }), { auth, rules });
    expect(e.reasons).toEqual([{ reason: 'credential-expired', message: 'Token expired' }]);
    expect(e.buckets).toEqual(['auth-blocked']);
  });

  it('POST without rule is policy-blocked; with rule needs confirmation but is executable', () => {
    const post = stored({ operationId: 'create' }, { operationId: 'create' });
    const bare = evaluate(post);
    expect(reasonsOf(bare)).toEqual(['no-authorization-rule']);
    expect(bare.buckets).toEqual(['policy-blocked']);
    expect(bare.needsConfirmation).toBe(true);
    const rules = [rule([{ method: 'POST', path: '/things' }], ['anonymous'])];
    const ok = evaluate(post, { rules });
    expect(ok.executable).toBe(true);
    expect(ok.reasons).toEqual([]);
    expect(ok.needsConfirmation).toBe(true);
    expect(ok.stateChanging).toBe(true);
    expect(evaluate(post, { rules, confirmed: true }).needsConfirmation).toBe(false);
  });

  it('non-test-owned id is policy-blocked', () => {
    const rules = [rule([{ method: 'DELETE', path: '/things/{id}' }], ['anonymous'], { pathParam: 'id', idPrefix: 'test-' })];
    const e = evaluate(stored({ operationId: 'remove' }, { operationId: 'remove', pathParams: { id: 'prod-1' } }), { rules });
    expect(reasonsOf(e)).toEqual(['resource-not-test-owned']);
    expect(e.buckets).toEqual(['policy-blocked']);
  });

  it('intent none on protected op is executable without credential and never asks resolve for a secret', () => {
    const resolve = vi.fn<AuthManager['resolve']>();
    const e = evaluate(stored({ operationId: 'me', authIntent: 'none' }, { operationId: 'me' }), { auth: fakeAuth(resolve) });
    expect(e.executable).toBe(true);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('environment mismatch blocks', () => {
    const e = evaluate(stored(), { environmentId: 'env-b' });
    expect(reasonsOf(e)).toContain('environment-mismatch');
    expect(e.buckets).toContain('policy-blocked');
    expect(e.executable).toBe(false);
  });

  it('returns all reasons', () => {
    const e = evaluate(
      stored(
        { operationId: 'create', reviewStatus: 'review-required', assertions: [], validation: { valid: false, draft: false, issues: [] } },
        { operationId: 'create', environmentId: 'env-x' },
      ),
    );
    expect(reasonsOf(e)).toEqual(['environment-mismatch', 'definition-invalid', 'not-approved', 'no-assertions', 'no-authorization-rule']);
    expect(e.buckets).toEqual(['policy-blocked', 'invalid', 'review-required']);
  });

  it('never reads a client flag: confirmation comes only from the typed input', () => {
    const post = stored({ operationId: 'create' }, { operationId: 'create' });
    const rules = [rule([{ method: 'POST', path: '/things' }], ['anonymous'])];
    const withExtra = { testCase: post, collection, environmentId: 'env-a', registry: [ENV], confirmStateChange: true } as Parameters<typeof evaluateEligibility>[0];
    expect(evaluateEligibility(withExtra, { policy: createAuthorizationPolicy(rules), auth: fakeAuth() }).needsConfirmation).toBe(true);
  });
});
