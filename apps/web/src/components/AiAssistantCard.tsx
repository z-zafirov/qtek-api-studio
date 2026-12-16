import type { AiMode } from '@studio/contracts';
import type { AiState } from '../state/studio-state.js';
import { Card } from './ui/Card.js';

export const AI_UNAVAILABLE = 'Corporate AI is not configured. AI-assisted test design and failure analysis are currently unavailable.';

/** Read-only summary of the AI state; requests are made in the AI Assistant view (AiPanel). */
export function AiAssistantCard({ aiMode, status }: { aiMode?: AiMode; status?: AiState['status'] }) {
  const inactive = status === undefined || (status.kind === 'ok' && !status.status.available);
  return (
    <Card title="AI Assistant" icon="ai" className={inactive ? 'ai inactive' : 'ai'}>
      {inactive && <p>{AI_UNAVAILABLE}</p>}
      {status?.kind === 'loading' && <p className="spinner">AI mode loading…</p>}
      {status?.kind === 'error' && <p>AI mode: unknown — nothing is sent</p>}
      {status?.kind === 'ok' && status.status.available && (
        <p>
          AI assistance is available in the AI Assistant view. <span className={status.status.label === 'LIVE' ? 'badge live' : 'badge offline'}>{status.status.label}</span>
        </p>
      )}
      {aiMode !== undefined && <p className="muted">{`Reported AI mode: ${aiMode}`}</p>}
    </Card>
  );
}
