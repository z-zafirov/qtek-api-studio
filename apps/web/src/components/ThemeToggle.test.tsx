import { isValidElement, type ButtonHTMLAttributes, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, getInitialTheme, saveTheme, type Theme } from '../theme.js';
import { ThemeToggle, ThemeToggleButton } from './ThemeToggle.js';

function stubBrowser(options: { stored?: string; prefers?: Theme; blocked?: boolean } = {}) {
  const store = new Map<string, string>(options.stored === undefined ? [] : [['qtek-theme', options.stored]]);
  const dataset: Record<string, string> = {};
  const blocked = (): never => {
    throw new Error('SecurityError');
  };
  vi.stubGlobal('localStorage', {
    getItem: options.blocked ? blocked : (key: string) => store.get(key) ?? null,
    setItem: options.blocked ? blocked : (key: string, value: string) => void store.set(key, value),
  });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === `(prefers-color-scheme: ${options.prefers})` }));
  vi.stubGlobal('document', { documentElement: { dataset } });
  return { store, dataset };
}

afterEach(() => vi.unstubAllGlobals());

describe('theme', () => {
  it.each([
    { name: 'stored choice over the OS setting', stored: 'light', prefers: 'dark', expected: 'light' },
    { name: 'OS light without a choice', stored: undefined, prefers: 'light', expected: 'light' },
    { name: 'OS dark without a choice', stored: undefined, prefers: 'dark', expected: 'dark' },
    { name: 'OS setting over an invalid stored value', stored: 'blue', prefers: 'light', expected: 'light' },
    { name: 'dark without any preference', stored: undefined, prefers: undefined, expected: 'dark' },
  ] as const)('uses $name', ({ stored, prefers, expected }) => {
    stubBrowser({ ...(stored === undefined ? {} : { stored }), ...(prefers === undefined ? {} : { prefers }) });
    expect(getInitialTheme()).toBe(expected);
  });

  it('applies without persisting, so the default keeps following the OS', () => {
    const { store, dataset } = stubBrowser();
    applyTheme('light');
    expect(dataset['theme']).toBe('light');
    expect(store.size).toBe(0);
  });

  it('persists a saved choice', () => {
    stubBrowser({ prefers: 'dark' });
    saveTheme('light');
    expect(getInitialTheme()).toBe('light');
  });

  it('survives blocked storage', () => {
    stubBrowser({ blocked: true, prefers: 'light' });
    expect(() => saveTheme('dark')).not.toThrow();
    expect(getInitialTheme()).toBe('light');
  });
});

describe('ThemeToggle', () => {
  it.each([
    { theme: 'dark', label: 'Switch to light theme', pressed: 'false', text: 'Light' },
    { theme: 'light', label: 'Switch to dark theme', pressed: 'true', text: 'Dark' },
  ] as const)('offers the other theme when $theme', ({ theme, label, pressed, text }) => {
    stubBrowser({ stored: theme });
    const html = renderToStaticMarkup(<ThemeToggle />);
    expect(html).toMatch(/^<button type="button"/);
    expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain(`title="${label}"`);
    expect(html).toContain(`aria-pressed="${pressed}"`);
    expect(html).toContain('<svg');
    expect(html).toContain(`<span>${text}</span>`);
  });

  it('applies and persists the other theme on click', () => {
    const { store, dataset } = stubBrowser();
    const onChange = vi.fn();
    const button: unknown = ThemeToggleButton({ theme: 'dark', onChange });
    if (!isValidElement(button)) throw new Error('not an element');
    (button as ReactElement<ButtonHTMLAttributes<HTMLButtonElement>>).props.onClick?.({} as never);
    expect(dataset['theme']).toBe('light');
    expect(store.get('qtek-theme')).toBe('light');
    expect(onChange).toHaveBeenCalledWith('light');
  });
});
