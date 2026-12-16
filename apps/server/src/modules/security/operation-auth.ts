import type {
  ApiCollection,
  ApiOperation,
  AuthIntent,
  AuthSchemeKind,
  BlockReason,
  OperationAuthCheck,
  TargetConfig,
} from '@studio/contracts';
import type { AuthManager } from './auth-manager.js';
import type { AuthorizationPolicy } from './authorization-policy.js';

/** Server-internal; never part of the contract. */
export type AuthPlan =
  | { kind: 'anonymous' }
  | { kind: 'credential'; ref: string; scheme: AuthSchemeKind }
  | { kind: 'synthetic-invalid'; scheme: AuthSchemeKind };

export interface OperationAuthInput {
  collection: ApiCollection;
  operation: ApiOperation;
  environment: TargetConfig | undefined;
  credentialRef?: string;
  authIntent?: AuthIntent;
  confirmStateChange?: boolean;
  pathParams?: Record<string, string>;
  queryParams?: Record<string, string>;
  headers?: Record<string, string>;
}

export interface OperationAuthDeps {
  policy: AuthorizationPolicy;
  auth: Pick<AuthManager, 'resolve' | 'isTokenOperation' | 'profiles'>;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const UNRESOLVED = /^\{\{[^}]+\}\}$/;

/** The only schemes the executor can inject: http bearer and http basic. */
function injectableScheme(collection: ApiCollection, name: string): AuthSchemeKind | undefined {
  const scheme = collection.securitySchemes.find((s) => s.name === name);
  if (scheme?.type !== 'http') return undefined;
  const kind = scheme.scheme?.toLowerCase();
  return kind === 'bearer' || kind === 'basic' ? kind : undefined;
}

/** Pure decision shared by dispatch and preflight. Every failing check adds a reason; nothing short-circuits. */
export function checkOperationAuth(input: OperationAuthInput, deps: OperationAuthDeps): OperationAuthCheck & { plan?: AuthPlan } {
  const { collection, operation, environment } = input;
  const { policy, auth } = deps;
  const authIntent: AuthIntent = input.authIntent ?? 'configured';
  const blocked: OperationAuthCheck['blocked'] = [];
  const block = (reason: BlockReason, message: string): void => {
    blocked.push({ reason, message });
  };
  const api = { title: collection.title, version: collection.version };
  const stateChanging = !SAFE_METHODS.has(operation.method);
  const origin = environment?.origin;

  // 1. Environment
  if (environment === undefined) block('environment-unknown', 'The environment is not registered');
  else {
    if (environment.status !== 'enabled' || origin === undefined) block('environment-disabled', 'The environment is disabled');
    if (!environment.allowedMethods.includes(operation.method)) {
      block('method-not-allowed', `${operation.method} is not allowed for this environment`);
    }
  }

  // 2. Reserved operation
  if (environment !== undefined && auth.isTokenOperation(environment.id, api, operation.method, operation.path)) {
    block('token-operation-reserved', 'This operation is the token operation of a credential profile and is reserved');
  }

  // 3. Unresolved input
  const supplied = [input.pathParams, input.queryParams, input.headers].flatMap((r) => Object.values(r ?? {}));
  if (supplied.some((v) => UNRESOLVED.test(v))) {
    block('unresolved-precondition', 'An input value is an unresolved {{variable}}');
  }

  // 4. Auth plan
  const ref = input.credentialRef;
  let plan: AuthPlan | undefined;
  let hasProfile = false;
  let authenticated = true;
  const alternatives = operation.security.filter((a) => a.schemes.length > 0);
  const singles = alternatives.flatMap((a) => {
    const only = a.schemes.length === 1 ? a.schemes[0] : undefined;
    const kind = only === undefined ? undefined : injectableScheme(collection, only.name);
    return kind === undefined ? [] : [kind];
  });

  if (authIntent === 'none') {
    plan = { kind: 'anonymous' };
  } else if (authIntent === 'synthetic-invalid') {
    const scheme = singles[0];
    if (scheme === undefined) block('unsupported-scheme', 'No http bearer or basic alternative to send an invalid credential for');
    else plan = { kind: 'synthetic-invalid', scheme };
  } else if (operation.security.length === 0) {
    plan = { kind: 'anonymous' };
  } else {
    const profile = ref === undefined ? undefined : auth.profiles().find((p) => p.id === ref);
    hasProfile = profile !== undefined;
    const matched = profile === undefined ? undefined : singles.find((s) => s === profile.scheme);
    if (matched === undefined && operation.security.some((a) => a.schemes.length === 0)) {
      plan = { kind: 'anonymous' };
    } else if (ref === undefined) {
      block('credential-missing', 'This operation requires a credential and none was selected');
    } else if (profile === undefined) {
      block('credential-missing', 'The credential profile does not exist');
    } else if (matched === undefined) {
      block('unsupported-scheme', 'No security alternative of this operation matches the credential profile');
    } else if (origin !== undefined && environment !== undefined) {
      const resolved = auth.resolve(ref, { environmentId: environment.id, origin, scheme: matched });
      if (resolved.ok) plan = { kind: 'credential', ref, scheme: matched };
      else {
        authenticated = false;
        block(resolved.reason, resolved.message);
      }
    }
  }

  // 5. Authorization
  let authorized = environment !== undefined;
  // A configured credential that did not resolve still names the profile the rule must permit.
  const unresolvedRef = authIntent === 'configured' && operation.security.length > 0 && !authenticated && hasProfile ? ref : undefined;
  const credentialRef = plan?.kind === 'credential' ? plan.ref : (unresolvedRef ?? 'anonymous');
  const ruleRequired = stateChanging || plan?.kind === 'credential' || unresolvedRef !== undefined;
  let rule = undefined as ReturnType<AuthorizationPolicy['match']>;
  if (environment !== undefined && ruleRequired) {
    const query = { environmentId: environment.id, api, method: operation.method, path: operation.path };
    rule = policy.match({ ...query, credentialRef });
    if (rule === undefined) {
      authorized = false;
      if (policy.forOperation(query) === undefined) block('no-authorization-rule', 'No authorization rule permits this operation');
      else block('profile-not-permitted', 'The authorization rule does not permit this credential profile');
    }
  }

  // 6. Resource scope
  const scope = rule?.resourceScope;
  if (stateChanging && scope !== undefined && operation.path.includes(`{${scope.pathParam}}`)) {
    const value = input.pathParams?.[scope.pathParam];
    if (value === undefined || !value.startsWith(scope.idPrefix)) {
      authorized = false;
      block('resource-not-test-owned', `The resource id must start with ${scope.idPrefix}`);
    }
  }

  // 7. Confirmation
  if (stateChanging && input.confirmStateChange !== true) block('confirmation-required', 'State-changing requests need explicit confirmation');

  const schemes = [...new Set(operation.security.flatMap((a) => a.schemes.map((s) => s.name)))];
  return {
    operationId: operation.id,
    method: operation.method,
    path: operation.path,
    requiresAuth: operation.requiresAuth,
    authOptional: operation.authOptional,
    stateChanging,
    schemes,
    credentialRef: plan?.kind === 'credential' ? plan.ref : null,
    authIntent,
    hasProfile,
    authenticated,
    authorized,
    needsConfirmation: stateChanging,
    blocked,
    ...(plan === undefined ? {} : { plan }),
  };
}
