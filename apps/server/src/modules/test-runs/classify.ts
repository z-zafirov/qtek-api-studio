import {
  RUN_TIMEOUT_MS,
  RunEvidenceSchema,
  type ExecutionResult,
  type RunEvidence,
  type SkipReason,
  type TestRunResult,
} from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import { runAssertions } from '../assertions/index.js';
import { redactJson } from '../security/redact.js';
import type { PreparedCase } from './prepare.js';

export type CaseOutcome =
  | { kind: 'result'; result: ExecutionResult }
  | { kind: 'refused'; error: unknown }
  | { kind: 'timed-out' }
  | { kind: 'not-run'; reason: SkipReason };

const MAX_MESSAGE = 500;
/** Never copied into evidence, even if an executor ever let one through. */
const UNSAFE_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie']);

const NOT_RUN_MESSAGES: Record<SkipReason, (runTimeoutMs: number) => string> = {
  'not-reviewed': () => 'Case needs review and was not marked reviewed',
  'no-assertions': () => 'Case has no assertions; a pass cannot be claimed without evidence',
  'unsupported-serialization': () => 'Case uses an unsupported parameter serialization',
  'run-timeout': (ms) => `Run timeout (${ms} ms) reached before this case started`,
};

/** Metadata only: never copies `body.value` or `request.body`. */
function toEvidence(result: ExecutionResult): RunEvidence {
  const evidence: RunEvidence =
    result.outcome === 'response'
      ? {
          method: result.request.method,
          url: result.request.url,
          statusCode: result.statusCode,
          contentType: result.contentType,
          safeHeaders: Object.fromEntries(Object.entries(result.safeHeaders).filter(([name]) => !UNSAFE_HEADERS.has(name.toLowerCase()))),
          bodyKind: result.body.kind,
          ...(result.redirectBlocked === undefined ? {} : { redirectBlocked: true }),
        }
      : { method: result.request.method, url: result.request.url, contentType: null, safeHeaders: {}, bodyKind: 'none' };
  // Defence in depth: the executor already redacted, and evidence holds no body values.
  return RunEvidenceSchema.parse(redactJson(evidence, []));
}

/** Pure and total: one verdict per prepared case. Pre-execution skips never reach this with a `result`. */
export function classifyCase(item: PreparedCase, outcome: CaseOutcome, measuredMs: number, runTimeoutMs = RUN_TIMEOUT_MS): TestRunResult {
  const base = {
    testCaseId: item.testCase.id,
    operationId: item.testCase.operationId,
    category: item.testCase.category,
    method: item.operation.method,
    path: item.operation.path,
    reviewed: item.reviewed,
    intentionalFailure: item.intentionalFailure,
  };
  const message = (text: string): { message: string } => ({ message: text.slice(0, MAX_MESSAGE) });

  switch (outcome.kind) {
    case 'not-run':
      return { ...base, verdict: 'skipped', skipReason: outcome.reason, ...message(NOT_RUN_MESSAGES[outcome.reason](runTimeoutMs)), durationMs: 0, assertionResults: [] };
    case 'timed-out':
      return {
        ...base,
        verdict: 'error',
        errorCode: 'RUN_TIMEOUT',
        ...message(`Run timeout (${runTimeoutMs} ms) reached while this case was running`),
        durationMs: measuredMs,
        assertionResults: [],
      };
    case 'refused': {
      const { error } = outcome;
      if (!(error instanceof AppError)) {
        return { ...base, verdict: 'error', errorCode: 'INTERNAL_ERROR', ...message('Unexpected runner error'), durationMs: measuredMs, assertionResults: [] };
      }
      if (error.code === 'UNSUPPORTED_SERIALIZATION') {
        return { ...base, verdict: 'skipped', skipReason: 'unsupported-serialization', ...message(error.message), durationMs: measuredMs, assertionResults: [] };
      }
      return { ...base, verdict: 'error', errorCode: error.code, ...message(error.message), durationMs: measuredMs, assertionResults: [] };
    }
    case 'result': {
      const { result } = outcome;
      if (result.outcome === 'transport-error') {
        return {
          ...base,
          verdict: 'error',
          errorCode: result.error.code,
          ...message(result.error.message),
          durationMs: result.durationMs,
          assertionResults: [],
          evidence: toEvidence(result),
        };
      }
      const assertionResults = runAssertions(result, item.testCase.assertions);
      return {
        ...base,
        verdict: assertionResults.every((a) => a.passed) ? 'passed' : 'failed',
        statusCode: result.statusCode,
        durationMs: result.durationMs,
        assertionResults,
        evidence: toEvidence(result),
      };
    }
  }
}
