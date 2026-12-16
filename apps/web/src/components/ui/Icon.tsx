export type IconName =
  | 'overview' | 'collections' | 'client' | 'designer' | 'runner' | 'reports' | 'export' | 'ai' | 'security'
  | 'pass' | 'fail' | 'error' | 'skip' | 'clock' | 'chart' | 'filter' | 'copy' | 'sun' | 'moon' | 'chevron'
  | 'lock' | 'unlock' | 'shield' | 'plus' | 'edit' | 'copy-case' | 'trash' | 'play' | 'check-all';

const PATHS: Record<IconName, string> = {
  overview: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  collections: 'M3 6h6l2 2h10v11H3z',
  client: 'M4 12h14M13 6l6 6-6 6',
  designer: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3',
  runner: 'M7 4l12 8-12 8z',
  reports: 'M5 20V10M12 20V4M19 20v-7',
  export: 'M12 15V3M7 8l5-5 5 5M4 15v5h16v-5',
  ai: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z',
  security: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  pass: 'M4 12l5 5L20 6',
  fail: 'M6 6l12 12M18 6L6 18',
  error: 'M12 3l10 18H2zM12 10v5M12 18v.01',
  skip: 'M5 5l9 7-9 7zM18 5v14',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  chart: 'M4 4v16h16M8 15l4-5 3 3 5-6',
  filter: 'M4 5h16l-6 8v6l-4-2v-4z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z',
  chevron: 'M9 6l6 6-6 6',
  lock: 'M6 11h12v9H6zM8 11V7a4 4 0 0 1 8 0v4',
  unlock: 'M6 11h12v9H6zM8 11V7a4 4 0 0 1 7-2.6',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  plus: 'M12 5v14M5 12h14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  'copy-case': 'M9 9h11v11H9zM5 15H4V4h11v1M14 12v5M11.5 14.5h5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  play: 'M7 4l12 8-12 8z',
  'check-all': 'M2 12l5 5L17 6M12 15l2 2L22 6',
};

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg className={`icon icon-${name}`} aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}
