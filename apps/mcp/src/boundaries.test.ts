import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = dirname(fileURLToPath(import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return full.endsWith('.ts') && !full.endsWith('.test.ts') ? [full] : [];
  });
}
const sources = sourceFiles(srcRoot).map((file) => ({ name: relative(srcRoot, file), text: readFileSync(file, 'utf8') }));
const offenders = (pattern: RegExp, except: string[] = []): string[] => sources.filter((s) => !except.includes(s.name) && pattern.test(s.text)).map((s) => s.name);

describe('MCP boundaries', () => {
  it('scans the whole workspace source', () => {
    expect(sources.map((s) => s.name)).toEqual(expect.arrayContaining(['index.ts', 'studio-client.ts', 'tools.ts', 'views.ts', 'selection.ts']));
  });
  it('calls fetch only in studio-client.ts', () => {
    expect(offenders(/\bfetch\s*\(|fetchImpl/, ['studio-client.ts'])).toEqual([]);
  });
  it('opens no other channel: no sockets, processes, files or code evaluation', () => {
    expect(offenders(/['"](node:)?(http|https|http2|net|tls|dgram|child_process|fs|fs\/promises)['"]|\beval\(|new Function/)).toEqual([]);
  });
  it('never writes to stdout, which is the MCP channel', () => {
    expect(offenders(/console\.(log|info|debug)|process\.stdout/)).toEqual([]);
  });
  it('mentions the review flag only where it is read from run results', () => {
    expect(offenders(/reviewed/, ['views.ts'])).toEqual([]);
  });
  it('does not import the server', () => {
    expect(offenders(/apps\/server|@studio\/server|\.\.\/\.\.\/server/)).toEqual([]);
  });
});
