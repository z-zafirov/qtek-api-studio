import type {
  Assertion,
  AuthIntent,
  ExportCaseStatus,
  ExportReason,
  ExportedAssertion,
  HttpMethod,
  RunCaseOrigin,
  TargetConfig,
  TestCaseRef,
} from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import { checkSchemaAssertable, toAjvSchema } from '../assertions/json-schema.js';
import { buildTargetUrl, checkRequestShape } from '../execution/request-plan.js';
import { isStateChanging } from '../test-runs/eligibility.js';
import type { PreparedCase, PreparedRun } from '../test-runs/prepare.js';
import type { checkOperationAuth } from '../security/operation-auth.js';
import { UnserializableError, jsonData } from './serialize.js';

/** What the generated runtime executes for one assertion. Mirrors `AssertionSpec` in `runtime.ts`. */
export type AssertionSpec =
  | { type: 'status'; expected: number }
  | { type: 'json-exists'; path: string }
  | { type: 'json-equals'; path: string; expected: unknown }
  | { type: 'schema'; schema: unknown }
  | { type: 'recorded-failure'; message: string };

export interface CaseSpec {
  method: HttpMethod;
  pathAndQuery: string;
  /** `none` never reads the token, even on a protected operation; `synthetic-invalid` sends a fixed, non-secret literal. */
  auth: 'bearer' | 'none' | 'synthetic-invalid';
  headers: Record<string, string>;
  bodyJson?: string;
  assertions: AssertionSpec[];
}

export interface CasePlan {
  caseId: string;
  operationId: string;
  /** Test title, before `safeTitle`. */
  title: string;
  method: HttpMethod;
  pathTemplate: string;
  status: ExportCaseStatus;
  reason?: ExportReason;
  /** `skipped`: why. `blocked`: the error the generated test throws. */
  message: string;
  /** Code of the `[studio:error]` a blocked test throws. */
  errorCode?: string;
  intentionalFailure: boolean;
  requiresAuth: boolean;
  assertions: ExportedAssertion[];
  /** Present only for `exported` cases. */
  spec?: CaseSpec;
  /** Stored cases only. */
  caseRef?: TestCaseRef;
  origin?: RunCaseOrigin;
  authIntent?: AuthIntent;
  credentialRef?: string | null;
}

/** What a stored case adds to a `PreparedCase`. `preblocked` is a refusal known before any planning (stale ref, invalid case). */
export interface StoredMeta {
  ref: TestCaseRef;
  origin: RunCaseOrigin;
  authIntent: AuthIntent;
  credentialRef: string | null;
  /** The runner's own auth decision for this case (`checkOperationAuth`); the export never decides auth itself. */
  authCheck?: ReturnType<typeof checkOperationAuth>;
  preblocked?: { reason: ExportReason; errorCode: string; message: string };
}

/** A legacy inline case has no `stored`. */
export type ExportItem = PreparedCase & { stored?: StoredMeta };
export type ExportRun = Omit<PreparedRun, 'items'> & { items: ExportItem[] };

const UNRESOLVED = /^\{\{[^}]+\}\}$/;

function hasUnresolved(value: unknown): boolean {
  if (typeof value === 'string') return UNRESOLVED.test(value);
  if (Array.isArray(value)) return value.some(hasUnresolved);
  if (typeof value === 'object' && value !== null) return Object.values(value).some(hasUnresolved);
  return false;
}

const DEMO_TITLE = 'CH-07 demo: intentional failure, not a Charge defect';
const SKIP_MESSAGES: Partial<Record<ExportReason, string>> = {
  'not-reviewed': 'Case needs review and was not marked reviewed',
  'no-assertions': 'Case has no assertions; a pass cannot be claimed without evidence',
};

const titleOf = (item: PreparedCase): string =>
  item.intentionalFailure
    ? `${item.testCase.id} ${DEMO_TITLE} - ${item.operation.method} ${item.operation.path}`
    : `${item.testCase.id} ${item.operation.method} ${item.operation.path} [${item.testCase.category}]`;

function mapAssertion(assertion: Assertion): { spec: AssertionSpec; exported: ExportedAssertion; warning?: string } {
  if (assertion.type !== 'schema') {
    return { spec: assertion, exported: { type: assertion.type, mode: 'checked' } };
  }
  const recorded = (message: string) => ({
    spec: { type: 'recorded-failure', message } satisfies AssertionSpec,
    exported: { type: 'schema', mode: 'recorded-failure', note: message } satisfies ExportedAssertion,
    warning: `schema assertion not exported as a check: ${message}`,
  });
  if (assertion.dialect === undefined) return recorded('schema assertion has no dialect');
  const assertable = checkSchemaAssertable(assertion.schema, assertion.dialect);
  if (!assertable.ok) return recorded(assertable.message);
  return { spec: { type: 'schema', schema: toAjvSchema(assertion.schema, assertion.dialect) }, exported: { type: 'schema', mode: 'checked' } };
}

/**
 * Pure. One plan per prepared case, in order, mirroring what a W3 run decides before it sends anything:
 * skips (review gate, no assertions, unsupported serialization), refusals (`blocked`, marked and never silent)
 * and everything else, which is exported with the same request the executor would build.
 */
export function planCases(prepared: ExportRun, registry: readonly TargetConfig[]): { cases: CasePlan[]; warnings: string[] } {
  const warnings: string[] = [];
  const cases = prepared.items.map((item): CasePlan => {
    const base = {
      caseId: item.testCase.id,
      operationId: item.testCase.operationId,
      title: titleOf(item),
      method: item.operation.method,
      pathTemplate: item.operation.path,
      intentionalFailure: item.intentionalFailure,
      requiresAuth: item.operation.requiresAuth,
      ...(item.stored === undefined
        ? {}
        : { caseRef: item.stored.ref, origin: item.stored.origin, authIntent: item.stored.authIntent, credentialRef: item.stored.credentialRef }),
    };
    const skipped = (reason: ExportReason, message: string): CasePlan => {
      warnings.push(`${base.caseId}: skipped (${reason}): ${message}`);
      return { ...base, status: 'skipped', reason, message, assertions: [] };
    };
    const blocked = (reason: ExportReason, errorCode: string, message: string): CasePlan => {
      warnings.push(`${base.caseId}: blocked (${reason}): ${message}`);
      return { ...base, status: 'blocked', reason, message, errorCode, assertions: [] };
    };

    if (item.stored?.preblocked !== undefined) {
      const { reason, errorCode, message } = item.stored.preblocked;
      return blocked(reason, errorCode, message);
    }
    if (item.testCase.requiresReview && !item.reviewed) return skipped('not-reviewed', SKIP_MESSAGES['not-reviewed'] as string);
    if (item.testCase.assertions.length === 0) return skipped('no-assertions', SKIP_MESSAGES['no-assertions'] as string);
    if (!prepared.environment.allowedMethods.includes(item.operation.method)) {
      return blocked('invalid-request', 'DESTINATION_DENIED', `Method ${item.operation.method} is not allowed on this environment`);
    }

    let shape: ReturnType<typeof checkRequestShape>;
    try {
      shape = checkRequestShape({ collection: prepared.collection, operation: item.operation, request: item.testCase.request });
    } catch (error) {
      if (error instanceof AppError && error.code === 'UNSUPPORTED_SERIALIZATION') return skipped('unsupported-serialization', error.message);
      if (error instanceof AppError) return blocked('invalid-request', error.code, error.message);
      throw error;
    }
    if (item.operation.method === 'OPTIONS') {
      return blocked('unsupported-method', 'UNSUPPORTED_METHOD', 'OPTIONS cannot be exported: Playwright has no dedicated request method for it');
    }

    let pathAndQuery: string;
    try {
      const url = buildTargetUrl({
        operation: item.operation,
        environment: prepared.environment,
        pathParams: item.testCase.request.pathParams,
        queryParams: item.testCase.request.queryParams,
        registry,
      });
      pathAndQuery = url.pathname + url.search;
    } catch (error) {
      if (error instanceof AppError) return blocked('invalid-request', error.code, error.message);
      throw error;
    }
    if (pathAndQuery.startsWith('//')) return blocked('invalid-request', 'DESTINATION_DENIED', 'A request path must not start with //');

    let auth: CaseSpec['auth'] = item.operation.requiresAuth ? 'bearer' : 'none';
    if (item.stored !== undefined) {
      const { request } = item.testCase;
      if (isStateChanging(item.operation.method)) {
        return blocked('state-changing', 'CONFIRMATION_REQUIRED', 'A state-changing case needs a confirmed run; the exported suite never sends writes');
      }
      if ([request.pathParams, request.queryParams, request.headers].some((r) => Object.values(r).some(hasUnresolved)) || hasUnresolved(request.body)) {
        return blocked('unresolved-variable', 'UNRESOLVED_VARIABLE', 'A value is an unresolved {{variable}}');
      }
      const { authCheck } = item.stored;
      if (authCheck === undefined) return blocked('invalid-request', 'AUTH_UNCHECKED', 'The auth decision could not be made for this case');
      const refusal = authCheck.blocked.find((b) => b.reason !== 'confirmation-required');
      if (refusal !== undefined) return blocked('invalid-request', refusal.reason.toUpperCase().replaceAll('-', '_'), refusal.message);
      const { plan } = authCheck;
      if (plan === undefined || plan.kind === 'anonymous') auth = 'none';
      else if (plan.scheme !== 'bearer') {
        return blocked('auth-unsupported', 'AUTH_UNSUPPORTED', `The exported suite can only send a bearer token (STUDIO_BEARER_TOKEN); the chosen scheme would be ${plan.scheme}`);
      } else auth = plan.kind === 'credential' ? 'bearer' : 'synthetic-invalid';
    }

    const mapped = item.testCase.assertions.map(mapAssertion);
    const spec: CaseSpec = {
      method: item.operation.method,
      pathAndQuery,
      auth,
      headers: shape.headers,
      ...(shape.bodyJson === undefined ? {} : { bodyJson: shape.bodyJson }),
      assertions: mapped.map((m) => m.spec),
    };
    try {
      jsonData(spec);
    } catch (error) {
      if (error instanceof UnserializableError) return blocked('unserializable', 'UNSERIALIZABLE', 'A value in this case cannot be embedded exactly');
      throw error;
    }
    for (const m of mapped) if (m.warning !== undefined) warnings.push(`${base.caseId}: ${m.warning}`);
    return { ...base, status: 'exported', message: '', assertions: mapped.map((m) => m.exported), spec };
  });
  return { cases, warnings };
}
