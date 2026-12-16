import { useEffect, useState } from 'react';
import { fetchHealth, type HealthState } from './api/health-client.js';
import { AppShell } from './components/AppShell.js';

export function App() {
  const [health, setHealth] = useState<HealthState | { kind: 'loading' }>({ kind: 'loading' });
  useEffect(() => {
    void fetchHealth().then(setHealth);
  }, []);
  return <AppShell health={health} />;
}
