import { describe, expect, it } from 'vitest';
import { HealthResponseSchema } from './health.js';

const valid = {
  status: 'ok',
  service: 'secure-ai-api-test-studio',
  version: '0.1.0',
  timestamp: '2026-01-01T00:00:00.000Z',
  modes: { ai: 'disabled', dataSource: 'fallback' },
};

describe('HealthResponseSchema', () => {
  it('accepts a valid health body', () => {
    expect(HealthResponseSchema.safeParse(valid).success).toBe(true);
  });
  it('rejects an extra key', () => {
    expect(HealthResponseSchema.safeParse({ ...valid, env: {} }).success).toBe(false);
  });
  it('rejects status degraded', () => {
    expect(HealthResponseSchema.safeParse({ ...valid, status: 'degraded' }).success).toBe(false);
  });
  it('rejects a non-ISO timestamp', () => {
    expect(HealthResponseSchema.safeParse({ ...valid, timestamp: 'yesterday' }).success).toBe(false);
  });
});
