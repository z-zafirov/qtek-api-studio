import { describe, expect, it } from 'vitest';
import { AuthorizationRuleSchema, AuthProfileStatusSchema } from './auth.js';
import { BlockReasonSchema } from './errors.js';

const rule = {
  id: 'fallback-crud',
  environmentId: 'fallback',
  api: { title: 'Fallback', version: '1.0.0' },
  operations: [{ method: 'POST', path: '/items' }],
  credentialRefs: ['anonymous'],
  note: 'synthetic',
};

describe('AuthorizationRuleSchema', () => {
  it('accepts a concrete rule', () => {
    expect(AuthorizationRuleSchema.safeParse(rule).success).toBe(true);
  });
  it('rule rejects wildcards and empty operations', () => {
    expect(AuthorizationRuleSchema.safeParse({ ...rule, operations: [] }).success).toBe(false);
    expect(AuthorizationRuleSchema.safeParse({ ...rule, operations: [{ method: '*', path: '/items' }] }).success).toBe(false);
    expect(AuthorizationRuleSchema.safeParse({ ...rule, operations: [{ method: 'POST', path: 'items' }] }).success).toBe(false);
    expect(AuthorizationRuleSchema.safeParse({ ...rule, id: 'Bad Id' }).success).toBe(false);
    expect(AuthorizationRuleSchema.safeParse({ ...rule, credentialRefs: [] }).success).toBe(false);
  });
});

describe('AuthProfileStatusSchema', () => {
  it('status schema has no field able to carry a secret', () => {
    expect(Object.keys(AuthProfileStatusSchema.shape).sort()).toEqual(
      [
        'acquiredAt',
        'configErrors',
        'environmentId',
        'expiresAt',
        'kind',
        'label',
        'lastError',
        'origin',
        'profileId',
        'scheme',
        'state',
        'tokenAvailable',
        'verification',
      ].sort(),
    );
  });
});

describe('BlockReasonSchema', () => {
  it('BlockReason enum is closed', () => {
    expect([...BlockReasonSchema.options].sort()).toEqual(
      [
        'environment-unknown',
        'environment-disabled',
        'method-not-allowed',
        'no-authorization-rule',
        'profile-not-permitted',
        'resource-not-test-owned',
        'confirmation-required',
        'unresolved-precondition',
        'credential-missing',
        'profile-environment-mismatch',
        'not-authenticated',
        'credential-expired',
        'unsupported-scheme',
        'token-operation-reserved',
      ].sort(),
    );
    expect(BlockReasonSchema.safeParse('anything-else').success).toBe(false);
  });
});
