import type { RunReport } from '@studio/contracts';
import { Card } from './ui/Card.js';
import { ProgressBar } from './ui/Meter.js';

export function CoverageCard({ coverage }: { coverage: RunReport['operationCoverage'] }) {
  return (
    <Card title="Operation coverage" className="coverage">
      <ProgressBar value={coverage.value} label="Operation coverage" />
      <p className="muted">{`${coverage.executed} of ${coverage.imported} imported operations · ${coverage.scopeLabel}`}</p>
    </Card>
  );
}
