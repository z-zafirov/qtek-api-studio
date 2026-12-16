import type { ApiIdentity, AuthorizationRule, HttpMethod } from '@studio/contracts';

export interface AuthorizationQuery {
  environmentId: string;
  api: ApiIdentity;
  method: HttpMethod;
  path: string;
  credentialRef: string | 'anonymous';
}

export interface AuthorizationPolicy {
  /** Exact match on every field; there are no wildcards. */
  match(query: AuthorizationQuery): AuthorizationRule | undefined;
  /** Exact match on everything except the credential, to tell "no rule" from "rule for another profile". */
  forOperation(query: Omit<AuthorizationQuery, 'credentialRef'>): AuthorizationRule | undefined;
}

export function createAuthorizationPolicy(rules: readonly AuthorizationRule[]): AuthorizationPolicy {
  const forOperation: AuthorizationPolicy['forOperation'] = (q) =>
    rules.find(
      (r) =>
        r.environmentId === q.environmentId &&
        r.api.title === q.api.title &&
        r.api.version === q.api.version &&
        r.operations.some((o) => o.method === q.method && o.path === q.path),
    );
  return {
    forOperation,
    match(q) {
      const rule = forOperation(q);
      return rule?.credentialRefs.includes(q.credentialRef) === true ? rule : undefined;
    },
  };
}
