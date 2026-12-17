import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

function tokens(theme: 'dark' | 'light'): Record<string, string> {
  const block = css.match(new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})\s*;/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const PAIRS: [string, string][] = [
  ['text', 'bg'], ['text', 'surface'], ['muted', 'surface'], ['muted', 'bg'], ['on-accent', 'accent'],
  ['pass', 'surface'], ['fail', 'surface'], ['warn-text', 'surface'], ['skip-text', 'surface'],
  ['blue-text', 'surface'], ['teal-text', 'surface'], ['purple-text', 'surface'], ['nav-active-text', 'nav-active-bg'],
  ['on-security', 'security'], ['blocked-text', 'blocked-bg'], ['draft-text', 'draft-bg'], ['teal-text', 'security-bg'],
  ...['get', 'post', 'put', 'patch', 'delete', 'neutral'].map((m): [string, string] => [`m-${m}-fg`, `m-${m}-bg`]),
];

describe.each(['dark', 'light'] as const)('%s theme contrast (WCAG AA)', (theme) => {
  const t = tokens(theme);
  it.each(PAIRS)('%s on %s is at least 4.5:1', (fg, bg) => {
    expect(t[fg], fg).toBeDefined();
    expect(t[bg], bg).toBeDefined();
    expect(contrast(t[fg] ?? '', t[bg] ?? '')).toBeGreaterThanOrEqual(4.5);
  });
});
