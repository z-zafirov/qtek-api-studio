import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// D-47: a component class with no rule in styles.css renders as raw browser HTML, which is how the W-FB screens shipped unstyled.
function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return name.endsWith('.tsx') && !name.endsWith('.test.tsx') ? [path] : [];
  });
}

/** Static class names from className="a b" and the literal parts of className={`a ${x}`}; template prefixes such as `tone-` are skipped. */
export function staticClassNames(source: string): string[] {
  const names = new Set<string>();
  for (const m of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{'([^']*)'\}|\{[^}]*?\?\s*'([^']*)'\s*:\s*'([^']*)'\})/g)) {
    const text = (m.slice(1).filter((g) => g !== undefined).join(' ')).replace(/\$\{[^}]*\}/g, ' ');
    for (const token of text.split(/\s+/)) {
      if (/^[a-z][a-z0-9-]*[a-z0-9]$/.test(token)) names.add(token);
    }
  }
  return [...names];
}

/** Card hooks: a section name on a Card, kept for tests and future styling, that needs no rule of its own. */
const HOOK_CLASSES = new Set(['coverage', 'design', 'export', 'builder', 'response', 'viewer']);

describe('component classes', () => {
  it('extracts static class names and skips template prefixes', () => {
    expect(staticClassNames('<a className="card run-history" /><b className={`dialog dialog-${v} tone-${t}`} />').sort()).toEqual(['card', 'dialog', 'run-history']);
  });

  it('every static class used by a component has a rule in styles.css', () => {
    const dir = new URL('.', import.meta.url).pathname;
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
    const defined = new Set([...css.matchAll(/\.([a-z][a-z0-9-]*)/g)].map((m) => m[1]));
    const missing = tsxFiles(dir).flatMap((file) =>
      staticClassNames(readFileSync(file, 'utf8'))
        .filter((name) => !defined.has(name) && !HOOK_CLASSES.has(name))
        .map((name) => `${file.slice(dir.length)}: .${name}`),
    );
    expect(missing).toEqual([]);
  });
});
