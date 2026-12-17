import type { RunReport } from '@studio/contracts';
import { Card } from './ui/Card.js';

/** Design coverage of stored cases; it never feeds the operation coverage, which counts executed operations only. */
export function DesignCoverageCard({ design }: { design: NonNullable<RunReport['design']> }) {
  const { storedCases } = design;
  return (
    <Card title="Design only — not execution coverage" className="coverage design">
      <p>{`${design.operationsWithCases} of ${design.imported} operations have stored cases (${design.operationsWithGeneratedCases} with generated cases)`}</p>
      <p>{`Stored cases: ${storedCases.generated} generated · ${storedCases.manual} manual · ${storedCases.modified} modified`}</p>
      <p className="muted">{design.scopeLabel}</p>
    </Card>
  );
}
