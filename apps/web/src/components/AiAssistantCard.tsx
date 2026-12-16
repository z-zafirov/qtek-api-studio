import type { AiMode } from '@studio/contracts';
import { Card } from './ui/Card.js';

export const AI_UNAVAILABLE = 'Corporate AI is not configured. AI-assisted test design and failure analysis are currently unavailable.';

export function AiAssistantCard({ aiMode }: { aiMode?: AiMode }) {
  return (
    <Card title="AI Assistant" icon="ai" className="ai">
      <p>{AI_UNAVAILABLE}</p>
      {aiMode !== undefined && <p className="muted">{`Reported AI mode: ${aiMode}`}</p>}
    </Card>
  );
}
