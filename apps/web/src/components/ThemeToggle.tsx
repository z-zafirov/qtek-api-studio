import { useState } from 'react';
import { applyTheme, getInitialTheme, saveTheme, type Theme } from '../theme.js';

function Icon({ theme }: { theme: Theme }) {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      {theme === 'light' ? (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5" />
        </>
      ) : (
        <path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z" />
      )}
    </svg>
  );
}

/** Shows the theme a click switches to, so the visible text is part of the accessible name. */
export function ThemeToggleButton({ theme, onChange }: { theme: Theme; onChange: (theme: Theme) => void }) {
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-pressed={theme === 'light'}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      onClick={() => {
        applyTheme(next);
        saveTheme(next);
        onChange(next);
      }}
    >
      <Icon theme={next} />
      <span>{next === 'light' ? 'Light' : 'Dark'}</span>
    </button>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState(getInitialTheme);
  return <ThemeToggleButton theme={theme} onChange={setTheme} />;
}
