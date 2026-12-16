import { describe, expect, it } from 'vitest';
import { ErrorEnvelopeSchema } from './errors.js';

describe('ErrorEnvelopeSchema', () => {
  it('accepts the envelope with and without details', () => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { code: 'NOT_FOUND', message: 'x' } }).success).toBe(true);
    expect(
      ErrorEnvelopeSchema.safeParse({
        error: { code: 'VALIDATION_FAILED', message: 'x', details: [{ path: 'a', message: 'b' }] },
      }).success,
    ).toBe(true);
  });
  it.each([
    'SPEC_INVALID',
    'SPEC_UNSUPPORTED_VERSION',
    'EXTERNAL_REF_BLOCKED',
    'SPEC_DISCOVERY_FAILED',
    'UPSTREAM_FETCH_FAILED',
    'UNKNOWN_ENVIRONMENT',
    'CREDENTIAL_UNAVAILABLE',
    'UNSUPPORTED_SERIALIZATION',
  ])('accepts the W1 code %s', (code) => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { code, message: 'x' } }).success).toBe(true);
  });
  it('accepts the W3 code RUN_IN_PROGRESS', () => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { code: 'RUN_IN_PROGRESS', message: 'x' } }).success).toBe(true);
  });
  it.each(['AI_DISABLED', 'AI_UNAVAILABLE', 'AI_OUTPUT_INVALID'])('accepts the W5 code %s', (code) => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { code, message: 'x' } }).success).toBe(true);
  });
  it.each([
    'AUTHORIZATION_DENIED',
    'CONFIRMATION_REQUIRED',
    'PRECONDITION_UNRESOLVED',
    'AUTH_FAILED',
    'AUTH_CONFIG_INVALID',
  ])('accepts the auth code %s', (code) => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { code, message: 'x' } }).success).toBe(true);
  });
  it('accepts a block reason and rejects an unknown one', () => {
    const ok = { error: { code: 'AUTHORIZATION_DENIED', message: 'x', reason: 'method-not-allowed' } };
    expect(ErrorEnvelopeSchema.safeParse(ok).success).toBe(true);
    expect(ErrorEnvelopeSchema.safeParse({ error: { ...ok.error, reason: 'nope' } }).success).toBe(false);
  });
  it('rejects an unknown code', () => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { code: 'BOOM', message: 'x' } }).success).toBe(false);
  });
  it('rejects extra keys', () => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { code: 'NOT_FOUND', message: 'x', stack: 's' } }).success).toBe(false);
    expect(ErrorEnvelopeSchema.safeParse({ error: { code: 'NOT_FOUND', message: 'x' }, extra: 1 }).success).toBe(false);
  });
});
