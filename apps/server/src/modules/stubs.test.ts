import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'test-utils' ? [] : sourceFiles(full);
    return full.endsWith('.ts') && !full.endsWith('.test.ts') ? [full] : [];
  });
}

describe('module stubs', () => {
  it('ai never executes, evaluates input or touches a credential seam', () => {
    const files = sourceFiles(join(srcRoot, 'modules', 'ai'));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const banned of [
        'createRequestExecutor',
        'RequestExecutor',
        'startTestRun',
        'createTestRunner',
        'CredentialResolver',
        'credentialResolver',
        'credentials.js',
        'outbound-http',
        'eval(',
        'new Function',
        'child_process',
      ]) {
        expect(text, `${file} contains ${banned}`).not.toContain(banned);
      }
    }
  });

  it('performs outbound HTTP only in the single gateway', () => {
    const gateway = join('modules', 'security', 'outbound-http.ts');
    const files = sourceFiles(srcRoot);
    expect(files.length).toBeGreaterThan(10);
    expect(files.filter((f) => f.endsWith(gateway))).toHaveLength(1);
    for (const file of files) {
      if (file.endsWith(gateway)) continue;
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/fetch\(/);
      expect(text, file).not.toMatch(/https?\.request/);
      expect(text, file).not.toMatch(/^import (?!type )[^;]*from 'node:https?'/m);
    }
    expect(readFileSync(join(srcRoot, gateway), 'utf8')).toMatch(/http\.request|transport\.request/);
  });

  it('test-runs and reporting never import createRequestExecutor or outbound-http', () => {
    const files = [...sourceFiles(join(srcRoot, 'modules', 'test-runs')), ...sourceFiles(join(srcRoot, 'modules', 'reporting'))];
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/createRequestExecutor/);
      expect(text, file).not.toMatch(/outbound-http/);
    }
  });

  it('playwright-export never evaluates input, performs outbound HTTP, or touches a credential seam', () => {
    const files = sourceFiles(join(srcRoot, 'modules', 'playwright-export'));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const banned of ['createRequestExecutor', 'outbound-http', 'CredentialResolver', 'credentialResolver', 'eval(', 'new Function']) {
        expect(text, `${file} contains ${banned}`).not.toContain(banned);
      }
    }
  });

  it('test-cases and bulk generation never execute', () => {
    const designDir = join(srcRoot, 'modules', 'test-design');
    const files = [
      ...sourceFiles(join(srcRoot, 'modules', 'test-cases')),
      join(designDir, 'bulk.ts'),
      join(designDir, 'merge.ts'),
    ];
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const banned of [
        'createRequestExecutor',
        'RequestExecutor',
        'startTestRun',
        'outbound-http',
        'CredentialResolver',
        'eval(',
        'new Function',
      ]) {
        expect(text, `${file} contains ${banned}`).not.toContain(banned);
      }
    }
  });

  it('adopt-proposal never executes or approves', () => {
    const text = readFileSync(join(srcRoot, 'modules', 'test-cases', 'adopt-proposal.ts'), 'utf8');
    for (const banned of ['createRequestExecutor', 'startTestRun', 'approve(', 'credentialRef:', 'outbound-http']) {
      expect(text, `adopt-proposal contains ${banned}`).not.toContain(banned);
    }
  });
});
