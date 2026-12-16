import { NotImplementedError } from '../../http/errors.js';

/**
 * HTTP execution against approved targets.
 * Every future outbound call MUST pass evaluateDestination first and use this policy.
 * A 3xx answer is returned as the result and is never followed.
 */
export const OUTBOUND_HTTP_POLICY = Object.freeze({
  redirect: 'manual' as const,
  timeoutMs: 10_000,
  maxResponseBytes: 1_048_576,
});

export function executeRequest(): never {
  throw new NotImplementedError('HTTP execution is planned for W1');
}
