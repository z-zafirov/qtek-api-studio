import type { AiAction, AiContext, AiMode, AiOperationContext, TargetConfig } from '@studio/contracts';

export interface AiProviderRequest {
  action: AiAction;
  context: AiContext;
}

/** `complete` returns `unknown` on purpose: the service validates every provider output before it is used. */
export interface AiProvider {
  readonly mode: 'mock' | 'live';
  readonly id: string;
  readonly label: string;
  complete(req: AiProviderRequest, signal: AbortSignal): Promise<unknown>;
}

/**
 * Plug-in point for an approved live provider (E4); none is registered today.
 * A live factory must call `evaluateDestination(url, 'POST', aiRegistry)` first and then `outboundRequest`,
 * and must never fall back to a public endpoint. Its outbound options belong in the factory's closure.
 */
export type AiProviderFactory = (entry: TargetConfig) => AiProvider;

export type ResolvedAiProvider = { kind: 'disabled' } | { kind: 'ready'; provider: AiProvider } | { kind: 'refused'; reason: string };

const PROPOSAL_ID_PLACEHOLDER = 'ai_placeholder';
const MAX_MOCK_PROPOSALS = 3;
const FAILURE_BY_ERROR: Readonly<Record<string, string>> = {
  DESTINATION_DENIED: 'The target policy refused the request; check the environment allowlist',
  UNKNOWN_ENVIRONMENT: 'The environment is not registered; pick an enabled environment',
  CREDENTIAL_UNAVAILABLE: 'The credential reference could not be resolved on the server',
  TIMEOUT: 'The target did not answer in time; check that it is running',
  CONNECTION_FAILED: 'The target could not be reached; check that it is running',
  TLS_ERROR: 'The TLS handshake failed; check the target certificate',
  RESPONSE_TOO_LARGE: 'The response exceeded the size limit; narrow the request',
  RUN_TIMEOUT: 'The run budget was exhausted; run fewer cases',
  UNSUPPORTED_SERIALIZATION: 'A parameter uses a serialization the executor does not support',
  VALIDATION_FAILED: 'The request was refused as invalid; compare it with the declared parameters',
};
const FAILURE_BY_ASSERTION: Readonly<Record<string, string>> = {
  status: 'Compare the observed status with the documented status codes',
  'json-exists': 'Check that the response body contains the expected field',
  'json-equals': 'Check the expected value against the response body; redacted keys compare as masked',
  schema: 'Compare the response body with the documented response schema',
};

export function createMockProvider(): AiProvider {
  return {
    mode: 'mock',
    id: 'mock',
    label: 'Mock (deterministic, not an AI model)',
    complete: (req) => Promise.resolve(req.context.kind === 'coverage-suggestions' ? coverage(req.context.environmentId, req.context.operation) : failure(req.context)),
  };
}

const describeConstraints = (c: AiOperationContext['parameters'][number]['constraints']): string =>
  Object.entries(c)
    .map(([key, value]) => `${key} ${Array.isArray(value) ? value.join('|') : String(value)}`)
    .join(', ');

function valueFor(p: AiOperationContext['parameters'][number]): string {
  const { enum: allowed, minimum, type } = p.constraints;
  if (allowed !== undefined && allowed[0] !== undefined) return String(allowed[0]);
  if (minimum !== undefined) return String(minimum);
  return type === 'integer' || type === 'number' ? '1' : 'mock';
}

function coverage(environmentId: string, operation: AiOperationContext): unknown {
  const suggestions = operation.parameters
    .filter((p) => Object.keys(p.constraints).length > 0)
    .map((p) => `MOCK: consider boundary values for ${p.in}.${p.name} (${describeConstraints(p.constraints)})`);
  suggestions.push(
    operation.documentedStatusCodes.length === 0
      ? 'MOCK: no status codes are documented for this operation'
      : `MOCK: documented status codes: ${operation.documentedStatusCodes.join(', ')}`,
  );
  const successCodes = operation.documentedStatusCodes.filter((c) => c >= 200 && c < 300).sort((a, b) => a - b).slice(0, MAX_MOCK_PROPOSALS);
  const pathParams = Object.fromEntries(operation.parameters.filter((p) => p.in === 'path').map((p) => [p.name, valueFor(p)]));
  const queryParams = Object.fromEntries(operation.parameters.filter((p) => p.in === 'query' && p.required).map((p) => [p.name, valueFor(p)]));
  if (operation.hasRequestBody) suggestions.push('MOCK: the operation has a request body; no body proposals were generated');
  const proposedTests = operation.hasRequestBody
    ? []
    : successCodes.map((code) => ({
        id: PROPOSAL_ID_PLACEHOLDER,
        operationId: operation.operationId,
        category: 'positive',
        request: { operationId: operation.operationId, environmentId, pathParams, queryParams, headers: {} },
        assertions: [{ type: 'status', expected: code }],
        requiresReview: true,
        rationale: `MOCK: positive case expecting documented status ${code}`,
      }));
  return {
    summary: `MOCK coverage suggestions for ${operation.method} ${operation.path}: ${suggestions.length} suggestion(s), ${proposedTests.length} proposed test(s)`,
    suggestions,
    proposedTests,
  };
}

function failure(context: Extract<AiContext, { kind: 'failure-analysis' }>): unknown {
  const { operation, result } = context;
  const failed = result.assertions.filter((a) => !a.passed);
  const types = failed.length === 0 ? 'none' : [...new Set(failed.map((a) => a.type))].join(', ');
  const lines = new Set<string>();
  const byError = result.errorClassification === undefined ? undefined : FAILURE_BY_ERROR[result.errorClassification];
  if (byError !== undefined) lines.add(byError);
  for (const a of failed) {
    const line = FAILURE_BY_ASSERTION[a.type];
    if (line !== undefined) lines.add(line);
  }
  if (lines.size === 0) lines.add('Re-run the case and compare the request with the operation definition');
  return {
    summary: `MOCK analysis of ${operation.method} ${operation.path}: verdict ${result.verdict}; ${failed.length} of ${result.assertions.length} assertions failed (${types})`,
    suggestions: [...lines].map((l) => `MOCK: ${l}`),
    proposedTests: [],
  };
}

/**
 * `live` is always refused today: even an enabled, verified registry entry has no factory behind it (D-31).
 * `disabled` and `refused` never reach a provider, so nothing is sent.
 */
export function resolveAiProvider(mode: AiMode, aiRegistry: readonly TargetConfig[]): ResolvedAiProvider {
  if (mode === 'disabled') return { kind: 'disabled' };
  if (mode === 'mock') return { kind: 'ready', provider: createMockProvider() };
  const approved = aiRegistry.some((t) => t.status === 'enabled' && t.verification === 'verified');
  return {
    kind: 'refused',
    reason: approved
      ? 'No provider factory is registered for the approved AI endpoint; live mode is refused'
      : 'No approved corporate AI provider (E4); live mode is refused',
  };
}
