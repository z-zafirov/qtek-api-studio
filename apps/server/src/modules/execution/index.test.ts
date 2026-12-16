import { describe, expect, it } from 'vitest';
import { NotImplementedError } from '../../http/errors.js';
import { OUTBOUND_HTTP_POLICY, executeRequest } from './index.js';

describe('execution', () => {
  it('has a frozen never-follow-redirects policy', () => {
    expect(Object.isFrozen(OUTBOUND_HTTP_POLICY)).toBe(true);
    expect(OUTBOUND_HTTP_POLICY.redirect).toBe('manual');
    expect(OUTBOUND_HTTP_POLICY.timeoutMs).toBeGreaterThan(0);
    expect(OUTBOUND_HTTP_POLICY.maxResponseBytes).toBeGreaterThan(0);
  });
  it('executeRequest is not implemented', () => {
    expect(() => executeRequest()).toThrow(NotImplementedError);
  });
});
