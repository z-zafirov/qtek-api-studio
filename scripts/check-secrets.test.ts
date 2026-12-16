import { describe, expect, it, vi } from 'vitest';
import { SECRET_RULES, isForbiddenPath, scanContent } from './check-secrets.js';

// Samples are built at runtime so this file never matches the scanner itself.
const samples: Record<string, string> = {
  'pem-private-key': '-----BEGIN ' + 'RSA PRIVATE KEY-----',
  'aws-access-key-id': 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP',
  'github-token': 'gh' + 'p_' + 'a'.repeat(30),
  'openai-style-key': 's' + 'k-' + 'a'.repeat(24),
  'bearer-token': 'Bear' + 'er ' + 'a'.repeat(24),
  'credential-assignment': 'pass' + 'word = "' + 'hunter22xyz' + '"',
};

describe('scanContent', () => {
  it('has a sample for every rule', () => {
    expect(SECRET_RULES.map((r) => r.id).sort()).toEqual(Object.keys(samples).sort());
  });
  it.each(Object.entries(samples))('detects %s', (id, sample) => {
    const findings = scanContent('x.ts', `line one\n${sample}\n`);
    expect(findings.map((f) => f.ruleId)).toContain(id);
    expect(findings[0]?.line).toBe(2);
  });
  it('ignores clean text and empty assignments', () => {
    expect(scanContent('x.ts', 'const a = 1;\npass' + 'word = ""\n')).toEqual([]);
  });
  it('never includes the matched value', () => {
    const findings = scanContent('x.ts', samples['github-token'] ?? '');
    expect(Object.keys(findings[0] ?? {}).sort()).toEqual(['line', 'path', 'ruleId']);
  });
  it('detects JSON-key and template-literal credential forms', () => {
    const value = 'hunter22xyz';
    for (const sample of ['{ "pass' + 'word": "' + value + '" }', '"api' + 'Key": "' + value + '"', 'const pass' + 'word = `' + value + '`']) {
      expect(scanContent('x.json', sample).map((f) => f.ruleId)).toContain('credential-assignment');
    }
  });
  it('does not run main on import', async () => {
    const log = vi.spyOn(console, 'log');
    vi.resetModules();
    await import('./check-secrets.js');
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('isForbiddenPath', () => {
  it.each([
    ['.env', true],
    ['.env.local', true],
    ['.env.example', false],
    ['certs/x.pem', true],
    ['a/b.key', true],
    ['id_rsa', true],
    ['src/index.ts', false],
  ])('%s -> %s', (p, expected) => {
    expect(isForbiddenPath(p)).toBe(expected);
  });
});
