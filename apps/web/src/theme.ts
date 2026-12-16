export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'qtek-theme';

// The one browser-storage access in the web app: it holds a UI preference only, never data or secrets (D-30).
// eslint-disable-next-line no-restricted-globals
const storage = (): Storage => localStorage;

function storedTheme(): Theme | undefined {
  try {
    const value = storage().getItem(STORAGE_KEY);
    return value === 'dark' || value === 'light' ? value : undefined;
  } catch {
    return undefined; // storage blocked or absent
  }
}

export function getInitialTheme(): Theme {
  const stored = storedTheme();
  if (stored !== undefined) return stored;
  return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset['theme'] = theme;
}

/** Persists an explicit choice. The OS default is never stored, so it keeps following the OS. */
export function saveTheme(theme: Theme): void {
  try {
    storage().setItem(STORAGE_KEY, theme);
  } catch {
    // storage blocked: the choice lasts until reload
  }
}
