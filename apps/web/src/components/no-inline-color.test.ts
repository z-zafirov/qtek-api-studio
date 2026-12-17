import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return name.endsWith('.tsx') && !name.endsWith('.test.tsx') ? [path] : [];
  });
}

describe('component colors', () => {
  it('new components use tokens, not hex colors', () => {
    const dir = new URL('.', import.meta.url).pathname;
    const offenders = tsxFiles(dir).filter((f) => !f.endsWith('AppShell.tsx') && /#[0-9a-fA-F]{3,6}\b/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
