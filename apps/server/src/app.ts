import type { StoredTestCase, TargetConfig } from '@studio/contracts';
import express, { type Express, type Router } from 'express';
import type { ServerConfig } from './config/env.js';
import { errorMiddleware, notFound } from './http/errors.js';
import { securityHeaders } from './http/security-headers.js';
import { createAiService } from './modules/ai/index.js';
import { createProposalStore } from './modules/ai/proposal-store.js';
import { resolveAiProvider, type AiProvider, type ResolvedAiProvider } from './modules/ai/provider.js';
import { createCollectionStore } from './modules/collections/index.js';
import { OUTBOUND_HTTP_POLICY, adaptCredentialResolver, createRequestExecutor, type CredentialResolver } from './modules/execution/index.js';
import { evaluateEligibility } from './modules/test-runs/eligibility.js';
import { preflight } from './modules/test-runs/preflight.js';
import { createTestCaseRepository, createTestCaseService } from './modules/test-cases/index.js';
import { createOpenApiImporter } from './modules/openapi-import/index.js';
import { createTestRunner, type TestRunnerDeps } from './modules/test-runs/index.js';
import { loadSyntheticPairwiseFixture, type SyntheticPairwiseFixture } from './modules/test-design/synthetic-fixture.js';
import type { AuthConfig } from './modules/security/auth-config.js';
import { createAuthManager } from './modules/security/auth-manager.js';
import { createAuthorizationPolicy } from './modules/security/authorization-policy.js';
import { createProfileCredentialStore, type CredentialStore } from './modules/security/credentials.js';
import type { OutboundOptions } from './modules/security/outbound-http.js';
import { buildAiProviderRegistry, buildExecutionRegistry, buildSpecSourceRegistry } from './modules/security/targets.js';
import { createAiRouter } from './routes/ai.js';
import { createAiProposalsRouter } from './routes/ai-proposals.js';
import { createAuthRouter } from './routes/auth.js';
import { createCollectionsRouter } from './routes/collections.js';
import { createCredentialsRouter } from './routes/credentials.js';
import { createEnvironmentsRouter } from './routes/environments.js';
import { createExecutionRouter } from './routes/execution.js';
import { createHealthRouter } from './routes/health.js';
import { createOpenApiImportRouter } from './routes/openapi-import.js';
import { createPlaywrightExportRouter } from './routes/playwright-export.js';
import { createTestCasesRouter } from './routes/test-cases.js';
import { createTestDesignRouter } from './routes/test-design.js';
import { createTestRunsRouter } from './routes/test-runs.js';

export interface AppDeps {
  config: ServerConfig;
  now?: () => Date;
  /** Execution environments. Defaults to the registry built from config. */
  registry?: readonly TargetConfig[];
  /** Origins allowed for specification retrieval. Defaults to the registry built from config. */
  specSources?: readonly TargetConfig[];
  credentialStore?: CredentialStore;
  /** Credential profiles and authorization rules. Defaults to none: unsafe methods and credentials are refused. */
  authConfig?: AuthConfig;
  /** Environment the credential profiles read secrets from. Defaults to process.env. */
  env?: NodeJS.ProcessEnv;
  /** Server-only secret source; never passed by the entry point. */
  credentialResolver?: CredentialResolver;
  /** Test seam for lookup, timeout and size limit. */
  outbound?: Partial<OutboundOptions>;
  /** Test seam: defaults to the labelled fixture under fixtures/fallback. */
  syntheticPairwise?: SyntheticPairwiseFixture;
  /** Test-only: never passed by the entry point. */
  testRuns?: Partial<Pick<TestRunnerDeps, 'runTimeoutMs' | 'newRunId' | 'clock'>>;
  /** Test-only: never passed by the entry point. */
  testCases?: { newId?: () => string; limits?: { maxTotal?: number; maxPerCollection?: number } };
  /** Test-only: never passed by the entry point. `null` forces disabled; a provider overrides resolution and reports its own mode. */
  ai?: { provider?: AiProvider | null; timeoutMs?: number };
  /** Test-only: never passed by the entry point. */
  extraRouters?: Router[];
}

export function createApp(deps: AppDeps): Express {
  const now = deps.now ?? (() => new Date());
  const registry = deps.registry ?? buildExecutionRegistry(deps.config);
  const specSources = deps.specSources ?? buildSpecSourceRegistry(deps.config);
  const authConfig: AuthConfig = deps.authConfig ?? { profiles: [], rules: [], configErrors: {} };
  const credentialStore = deps.credentialStore ?? createProfileCredentialStore(authConfig.profiles);
  const outbound: OutboundOptions = {
    timeoutMs: OUTBOUND_HTTP_POLICY.timeoutMs,
    maxResponseBytes: OUTBOUND_HTTP_POLICY.maxResponseBytes,
    ...deps.outbound,
  };
  const syntheticPairwise = deps.syntheticPairwise ?? loadSyntheticPairwiseFixture();
  const collections = createCollectionStore();
  const importer = createOpenApiImporter({ specSources, outbound, now });
  const policy = createAuthorizationPolicy(authConfig.rules);
  const authManager = createAuthManager({ config: authConfig, registry, collections, outbound, env: deps.env ?? process.env });
  // A test-seam resolver replaces the profile manager; it is still subject to the policy.
  const auth =
    deps.credentialResolver === undefined ? authManager : adaptCredentialResolver(credentialStore, deps.credentialResolver, registry);
  const executor = createRequestExecutor({
    collections,
    registry,
    credentialStore,
    policy,
    auth,
    ...(deps.credentialResolver === undefined ? {} : { credentialResolver: deps.credentialResolver }),
    outbound,
  });
  const proposals = createProposalStore();
  const testCaseRepository = createTestCaseRepository(deps.testCases?.limits);
  const testCases = createTestCaseService({
    repository: testCaseRepository,
    collections,
    registry,
    credentialStore,
    now,
    ...(deps.testCases?.newId === undefined ? {} : { newId: deps.testCases.newId }),
  });
  const runner = createTestRunner({
    executor,
    collections,
    registry,
    syntheticPairwise,
    proposals: proposals.lookup,
    testCases,
    policy,
    auth,
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...deps.testRuns,
  });

  const isCurrentlyEligible = (c: StoredTestCase): boolean => {
    const collection = collections.get(c.collectionId);
    if (collection === undefined) return false;
    return evaluateEligibility({ testCase: c, collection, environmentId: c.request.environmentId, registry }, { policy, auth }).executable;
  };

  const resolved: ResolvedAiProvider =
    deps.ai?.provider === null
      ? { kind: 'disabled' }
      : deps.ai?.provider !== undefined
        ? { kind: 'ready', provider: deps.ai.provider }
        : resolveAiProvider(deps.config.aiMode, buildAiProviderRegistry());
  const ai = createAiService({
    mode: deps.config.aiMode,
    provider: resolved,
    collections,
    runs: runner,
    registry,
    proposals,
    ...(deps.ai?.timeoutMs === undefined ? {} : { timeoutMs: deps.ai.timeoutMs }),
  });

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  // Mounted before the global 100 kb parser: the import route carries its own 3 MB parser.
  app.use('/api', createOpenApiImportRouter({ importer, collections }));
  // Same for the run route: its own 1 MB parser, because schema assertions inflate the body.
  app.use('/api', createTestRunsRouter({ runner, preflight: (req) => preflight(req, { testCases, collections, registry, policy, auth }) }));
  // Export carries its own 1 MB parser too. It never executes, so it never takes the run lock.
  // Test cases carry their own 1 MB parser as well.
  app.use('/api', createTestCasesRouter({ testCases }));
  app.use('/api', createPlaywrightExportRouter({ collections, registry, syntheticPairwise, proposals: proposals.lookup, testCases, authz: { policy, auth } }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', createHealthRouter({ config: deps.config, now, registry }));
  app.use('/api', createCollectionsRouter({ collections }));
  app.use('/api', createEnvironmentsRouter({ registry }));
  app.use('/api', createCredentialsRouter({ credentialStore }));
  app.use('/api', createAuthRouter({ authManager, policy, collections, registry }));
  app.use('/api', createExecutionRouter({ executor }));
  app.use('/api', createTestDesignRouter({ collections, registry, syntheticPairwise, testCases, isCurrentlyEligible, clock: () => performance.now(), now }));
  app.use('/api', createAiRouter({ ai }));
  app.use('/api', createAiProposalsRouter({ proposals: proposals.lookup, testCases, collections }));
  for (const router of deps.extraRouters ?? []) app.use('/api', router);
  app.use('/api', notFound);
  app.use(errorMiddleware);
  return app;
}
