import type { Assertion, ExecutionResult } from '@studio/contracts';
import { isDeepStrictEqual } from 'node:util';
import { resolvePointer } from './json-pointer.js';
import { checkSchemaAssertable, validateAgainstSchema } from './json-schema.js';

export interface AssertionOutcome {
  type: Assertion['type'];
  passed: boolean;
  message: string;
}

type ResponseResult = Extract<ExecutionResult, { outcome: 'response' }>;

const show = (value: unknown): string => JSON.stringify(value) ?? 'undefined';

function evaluate(result: ResponseResult, assertion: Assertion): { passed: boolean; message: string } {
  if (assertion.type === 'status') {
    const passed = result.statusCode === assertion.expected;
    return { passed, message: passed ? `Status is ${assertion.expected}` : `Expected status ${assertion.expected}, got ${result.statusCode}` };
  }
  if (result.body.kind !== 'json') return { passed: false, message: `Response body is not JSON (${result.body.kind})` };
  const body = result.body.value;
  if (assertion.type === 'schema') {
    if (assertion.dialect === undefined) return { passed: false, message: 'schema assertion has no dialect' };
    const assertable = checkSchemaAssertable(assertion.schema, assertion.dialect);
    if (!assertable.ok) return { passed: false, message: assertable.message };
    const verdict = validateAgainstSchema(body, assertion.schema, assertion.dialect);
    return verdict.ok ? { passed: true, message: 'Body matches the schema' } : { passed: false, message: verdict.message };
  }
  const found = resolvePointer(body, assertion.path);
  if (!found.found) {
    return found.reason === 'invalid-pointer'
      ? { passed: false, message: `JSON pointer "${assertion.path}" is invalid` }
      : { passed: false, message: `Nothing at JSON pointer "${assertion.path}"` };
  }
  if (assertion.type === 'json-exists') return { passed: true, message: `Found a value at "${assertion.path}"` };
  const passed = isDeepStrictEqual(found.value, assertion.expected);
  return {
    passed,
    message: passed ? `Value at "${assertion.path}" equals ${show(assertion.expected)}` : `Value at "${assertion.path}" differs from the expected ${show(assertion.expected)}`,
  };
}

/** Pure and total: one outcome per assertion, in order. Messages never contain response values. */
export function runAssertions(result: ExecutionResult, assertions: readonly Assertion[]): AssertionOutcome[] {
  return assertions.map((assertion) => {
    if (result.outcome === 'transport-error') {
      return { type: assertion.type, passed: false, message: `No response: transport error ${result.error.code}` };
    }
    try {
      return { type: assertion.type, ...evaluate(result, assertion) };
    } catch {
      return { type: assertion.type, passed: false, message: 'Assertion could not be evaluated' };
    }
  });
}
