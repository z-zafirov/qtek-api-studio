import {
  AI_PROVIDER_TIMEOUT_MS,
  AiAssistResponseSchema,
  AiContextPreviewResponseSchema,
  AiStatusResponseSchema,
  type AiAction,
  type AiAssistRequest,
  type AiAssistResponse,
  type AiContext,
  type AiContextPreviewResponse,
  type AiMode,
  type AiModeLabel,
  type AiStatusResponse,
  type ApiCollection,
  type ApiOperation,
  type TargetConfig,
} from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import type { TestRunner } from '../test-runs/index.js';
import { buildCoverageContext, buildFailureContext } from './context.js';
import type { ResolvedAiProvider } from './provider.js';
import type { ProposalStore } from './proposal-store.js';
import { validateProviderOutput } from './proposals.js';

export interface AiServiceDeps {
  mode: AiMode;
  provider: ResolvedAiProvider;
  collections: Pick<CollectionStore, 'findOperation'>;
  runs: Pick<TestRunner, 'getRun'>;
  registry: readonly TargetConfig[];
  proposals: ProposalStore;
  timeoutMs?: number;
}

export interface AiService {
  status(): AiStatusResponse;
  preview(req: AiAssistRequest): AiContextPreviewResponse;
  assist(req: AiAssistRequest): Promise<AiAssistResponse>;
}

interface Resolved {
  context: AiContext;
  collection: ApiCollection;
  operation: ApiOperation;
  environmentId: string;
}

const ACTIONS: AiAction[] = ['failure-analysis', 'coverage-suggestions'];
const LABELS: Record<AiMode, AiModeLabel> = { mock: 'MOCK', live: 'LIVE', disabled: 'DISABLED' };
const UNAVAILABLE = 'The AI provider is unavailable. Nothing was generated and no fallback was used.';

/** AI assistance. Never executes a request and never touches a credential: it reads stores and calls the provider. */
export function createAiService(deps: AiServiceDeps): AiService {
  const timeoutMs = deps.timeoutMs ?? AI_PROVIDER_TIMEOUT_MS;
  const mode: AiMode = deps.provider.kind === 'ready' ? deps.provider.provider.mode : deps.mode;

  function resolve(req: AiAssistRequest): Resolved {
    if (req.action === 'coverage-suggestions') {
      const found = deps.collections.findOperation(req.collectionId, req.operationId);
      if (found === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection or operation not found');
      if (!deps.registry.some((t) => t.id === req.environmentId)) throw new AppError(400, 'UNKNOWN_ENVIRONMENT', 'Unknown environment');
      return {
        context: buildCoverageContext({ collection: found.collection, operation: found.operation, environmentId: req.environmentId }),
        collection: found.collection,
        operation: found.operation,
        environmentId: req.environmentId,
      };
    }
    const run = deps.runs.getRun(req.runId);
    if (run === undefined) throw new AppError(404, 'NOT_FOUND', 'Run not found');
    const result = run.results.find((r) => r.testCaseId === req.testCaseId);
    if (result === undefined) throw new AppError(404, 'NOT_FOUND', 'Result not found');
    if (result.verdict !== 'failed' && result.verdict !== 'error') {
      throw new AppError(400, 'VALIDATION_FAILED', 'Invalid AI request', [{ path: 'testCaseId', message: 'Failure analysis needs a failed or error result' }]);
    }
    const found = deps.collections.findOperation(run.collectionId, result.operationId);
    if (found === undefined) throw new AppError(404, 'NOT_FOUND', 'Operation not found');
    return { context: buildFailureContext({ run, result, operation: found.operation }), collection: found.collection, operation: found.operation, environmentId: run.environmentId };
  }

  async function complete(provider: Extract<ResolvedAiProvider, { kind: 'ready' }>['provider'], action: AiAction, context: AiContext): Promise<unknown> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('timeout'));
      }, timeoutMs);
    });
    try {
      // The call may throw synchronously or never settle; either way the underlying error is neither logged nor echoed.
      const call = Promise.resolve().then(() => provider.complete({ action, context }, controller.signal));
      call.catch(() => undefined);
      return await Promise.race([call, timeout]);
    } catch {
      throw new AppError(503, 'AI_UNAVAILABLE', UNAVAILABLE);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  return {
    status() {
      const { provider } = deps;
      if (provider.kind === 'ready') {
        const mock = provider.provider.mode === 'mock';
        return AiStatusResponseSchema.parse({
          mode,
          label: LABELS[mode],
          available: true,
          provider: { id: provider.provider.id, label: provider.provider.label },
          actions: ACTIONS,
          limitations: [
            ...(mock ? ['Mock output is deterministic and not produced by an AI model'] : []),
            'The context sent is limited to the allowlisted fields shown in the preview',
            'Proposals need review before they can run; assistance never executes a request',
          ],
        });
      }
      return AiStatusResponseSchema.parse({
        mode,
        label: LABELS[mode],
        available: false,
        provider: null,
        actions: [],
        limitations: [provider.kind === 'disabled' ? 'AI is disabled (AI_MODE=disabled); nothing is sent' : provider.reason, 'The context preview still works'],
      });
    },
    preview(req) {
      const { context } = resolve(req);
      return AiContextPreviewResponseSchema.parse({ mode, label: LABELS[mode], context });
    },
    async assist(req) {
      const { context, collection, operation, environmentId } = resolve(req);
      const { provider } = deps;
      if (provider.kind === 'disabled') throw new AppError(503, 'AI_DISABLED', 'AI assistance is disabled (AI_MODE=disabled). Nothing was sent.');
      if (provider.kind === 'refused') throw new AppError(503, 'AI_UNAVAILABLE', UNAVAILABLE);
      const label = provider.provider.mode === 'mock' ? 'MOCK' : 'LIVE';
      const raw = await complete(provider.provider, req.action, context);
      const out = validateProviderOutput(raw, { action: req.action, context, collection, operation, environmentId, label });
      // Parse before saving: a refusal must leave no stored proposal.
      const response = AiAssistResponseSchema.parse({
        action: req.action,
        mode: provider.provider.mode,
        label,
        context,
        summary: out.summary,
        suggestions: out.suggestions,
        proposedTests: out.proposedTests,
        rejected: out.rejected,
      });
      for (const proposal of response.proposedTests) deps.proposals.save(collection.id, proposal);
      return response;
    },
  };
}
