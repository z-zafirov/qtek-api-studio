import type { TargetConfig } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { evaluateDestination } from './target-policy.js';
import { CHARGE_DEMO_ORIGIN, buildExecutionRegistry } from './targets.js';

describe('evaluateDestination', () => {
  it('allows the fallback origin', () => {
    expect(evaluateDestination('http://127.0.0.1:4010/fallback/v1/stations', 'GET')).toEqual({
      allowed: true,
      targetId: 'charge-fallback',
    });
  });
  it.each([
    'https://charge-web.qacraft.org/',
    'https://example.com/',
    'http://127.0.0.1:4011/',
    'http://localhost:4010/',
    'http://127.0.0.1.evil.test:4010/',
  ])('denies unknown destination %s', (url) => {
    expect(evaluateDestination(url, 'GET')).toEqual({ allowed: false, reason: 'UNKNOWN_DESTINATION' });
  });
  it('denies credentials in the URL', () => {
    expect(evaluateDestination('http://u:p@127.0.0.1:4010/', 'GET')).toEqual({ allowed: false, reason: 'CREDENTIALS_IN_URL' });
  });
  it.each(['file:///etc/passwd', 'javascript:alert(1)'])('denies protocol of %s', (url) => {
    expect(evaluateDestination(url, 'GET')).toEqual({ allowed: false, reason: 'PROTOCOL_NOT_ALLOWED' });
  });
  it.each(['not a url', 'http://127.0.0.1:4010.evil.test/'])('denies invalid URL %s', (url) => {
    expect(evaluateDestination(url, 'GET')).toEqual({ allowed: false, reason: 'INVALID_URL' });
  });
  it('denies unsafe methods on the live charge-demo target', () => {
    const registry = buildExecutionRegistry({ chargeDemoEnabled: true });
    expect(evaluateDestination(`${CHARGE_DEMO_ORIGIN}/x`, 'POST', registry)).toEqual({ allowed: false, reason: 'METHOD_NOT_ALLOWED' });
    expect(evaluateDestination(`${CHARGE_DEMO_ORIGIN}/x`, 'GET', registry)).toMatchObject({ allowed: true });
  });
  it('denies TRACE on the fallback', () => {
    const registry = buildExecutionRegistry({ chargeDemoEnabled: false });
    expect(evaluateDestination('http://127.0.0.1:4010/', 'TRACE', registry)).toEqual({ allowed: false, reason: 'METHOD_NOT_ALLOWED' });
  });
  it('denies a disabled target', () => {
    const registry: TargetConfig[] = [
      { id: 'off', label: 'Off', status: 'disabled', verification: 'verified', origin: 'https://api.example.test', allowedMethods: ['GET'] },
    ];
    expect(evaluateDestination('https://api.example.test/x', 'GET', registry)).toEqual({ allowed: false, reason: 'TARGET_DISABLED' });
  });
});
