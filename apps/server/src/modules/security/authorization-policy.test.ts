import type { AuthorizationRule } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { createAuthorizationPolicy } from './authorization-policy.js';

const rule: AuthorizationRule = {
  id: 'r1',
  environmentId: 'env-a',
  api: { title: 'Demo', version: '1' },
  operations: [{ method: 'POST', path: '/things' }],
  credentialRefs: ['profile-a', 'anonymous'],
  note: 'test rule',
};
const query = { environmentId: 'env-a', api: { title: 'Demo', version: '1' }, method: 'POST' as const, path: '/things', credentialRef: 'profile-a' };

describe('authorization policy', () => {
  it('exact match on env, api, method, path, ref; no wildcard', () => {
    const policy = createAuthorizationPolicy([rule]);
    expect(policy.match(query)).toBe(rule);
    expect(policy.match({ ...query, credentialRef: 'anonymous' })).toBe(rule);
    expect(policy.match({ ...query, environmentId: 'env-b' })).toBeUndefined();
    expect(policy.match({ ...query, api: { title: 'Demo', version: '2' } })).toBeUndefined();
    expect(policy.match({ ...query, api: { title: 'Other', version: '1' } })).toBeUndefined();
    expect(policy.match({ ...query, method: 'PUT' })).toBeUndefined();
    expect(policy.match({ ...query, path: '/things/{id}' })).toBeUndefined();
    expect(policy.match({ ...query, path: '/*' })).toBeUndefined();
    expect(policy.match({ ...query, credentialRef: 'profile-b' })).toBeUndefined();
    expect(policy.match({ ...query, credentialRef: '*' })).toBeUndefined();
    expect(policy.forOperation({ ...query })).toBe(rule);
  });
});
