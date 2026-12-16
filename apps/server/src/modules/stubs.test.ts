import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NotImplementedError } from '../http/errors.js';
import { assist } from './ai/index.js';
import { runAssertions } from './assertions/index.js';
import { listCollections } from './collections/index.js';
import { exportPlaywright } from './playwright-export/index.js';
import { buildReport } from './reporting/index.js';
import { designTests } from './test-design/index.js';
import { startTestRun } from './test-runs/index.js';

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'test-utils' ? [] : sourceFiles(full);
    return full.endsWith('.ts') && !full.endsWith('.test.ts') ? [full] : [];
  });
}

describe('module stubs', () => {
  it.each([
    ['ai', assist],
    ['assertions', runAssertions],
    ['collections', listCollections],
    ['playwright-export', exportPlaywright],
    ['reporting', buildReport],
    ['test-design', designTests],
    ['test-runs', startTestRun],
  ] as const)('%s throws NotImplementedError', (_name, fn) => {
    expect(() => fn()).toThrow(NotImplementedError);
  });

  it('performs no outbound HTTP in server sources', () => {
    const files = sourceFiles(srcRoot);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/fetch\(/);
      expect(text, file).not.toMatch(/https?\.request/);
    }
  });
});
