import type { TestRunResult } from '@studio/contracts';
import { Icon, type IconName } from './ui/Icon.js';

const ICONS: Record<TestRunResult['verdict'], IconName> = { passed: 'pass', failed: 'fail', error: 'error', skipped: 'skip' };

/** Always next to the verdict text, so colour is never the only signal. */
export function VerdictIcon({ verdict }: { verdict: TestRunResult['verdict'] }) {
  return (
    <span className={`icon-${verdict}`}>
      <Icon name={ICONS[verdict]} />
    </span>
  );
}
