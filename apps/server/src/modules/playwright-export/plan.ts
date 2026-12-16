import type { Assertion, ExportCaseStatus, ExportReason, ExportedAssertion, HttpMethod, TargetConfig } from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import { checkSchemaAssertable, toAjvSchema } from '../assertions/json-schema.js';
import { buildTargetUrl, checkRequestShape } from '../execution/request-plan.js';
import type { PreparedCase, PreparedRun } from '../test-runs/prepare.js';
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
  requiresAuth: boolean;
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
export function planCases(prepared: PreparedRun, registry: readonly TargetConfig[]): { cases: CasePlan[]; warnings: string[] } {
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
    };
    const skipped = (reason: ExportReason, message: string): CasePlan => {
      warnings.push(`${base.caseId}: skipped (${reason}): ${message}`);
      return { ...base, status: 'skipped', reason, message, assertions: [] };
    };
    const blocked = (reason: ExportReason, errorCode: string, message: string): CasePlan => {
      warnings.push(`${base.caseId}: blocked (${reason}): ${message}`);
      return { ...base, status: 'blocked', reason, message, errorCode, assertions: [] };
    };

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

    const mapped = item.testCase.assertions.map(mapAssertion);
    const spec: CaseSpec = {
      method: item.operation.method,
      pathAndQuery,
      requiresAuth: item.operation.requiresAuth,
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
