import type { AiMode } from '@studio/contracts';
import type { ServerConfig } from '../../config/env.js';
import { NotImplementedError } from '../../http/errors.js';

/** Corporate AI assistance. No provider, SDK or network access exists in W0. */
export function getAiStatus(config: Pick<ServerConfig, 'aiMode'>): { mode: AiMode; provider: null } {
  return { mode: config.aiMode, provider: null };
}

export function assist(): never {
  throw new NotImplementedError('AI assistance is not available in W0');
}
