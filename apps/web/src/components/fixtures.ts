import type { AiAssistResponse, AiContextPreviewResponse, AiStatusResponse, ApiCollection, ApiOperation, CaseEligibility, EligibilityBucket, ExportPlaywrightResponse, GenerateTestsResponse, PreflightResponse, StoredTestCase, TestCaseListResponse, TestRunDetail, TestRunResult } from '@studio/contracts';

export const param = (name: string, location: 'path' | 'query' | 'header', over: Record<string, unknown> = {}) => ({
  name,
  in: location,
  required: false,
  deprecated: false,
  serialization: { style: location === 'query' ? 'form' : 'simple', explode: false, supported: true },
  ...over,
});

export const getStation: ApiOperation = {
  id: 'getStation',
  method: 'GET',
  path: '/fallback/v1/stations/{stationId}',
  tags: ['stations'],
  deprecated: false,
  security: [],
  requiresAuth: false,
  securitySource: 'none',
  authOptional: false,
  parameters: [param('stationId', 'path', { required: true, description: 'Station identifier', example: 'fallback-station-001' })],
  responses: {},
};

export const listSessions: ApiOperation = {
  id: 'listSessions',
  method: 'GET',
  path: '/fallback/v1/sessions',
  tags: [],
  deprecated: false,
  security: [{ schemes: [{ name: 'HTTPBearer', scopes: [] }] }],
  requiresAuth: true,
  securitySource: 'operation',
  authOptional: false,
  parameters: [],
  responses: {},
};

export const fixtureCollection: ApiCollection = {
  id: 'col_1',
  title: 'FALLBACK Charge-like',
  version: '0.0.0-fallback',
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
  declaredServers: [],
  tags: [],
  globalSecurity: [],
  securitySchemes: [],
  operations: [getStation, listSessions],
};

export const generateResponse: GenerateTestsResponse = {
  collectionId: 'col_1',
  operationId: 'getStation',
  environmentId: 'charge-fallback',
  dataClass: 'synthetic',
  cases: [
    {
      id: 'tc_0123456789abcdef',
      operationId: 'getStation',
      category: 'positive',
      request: { operationId: 'getStation', environmentId: 'charge-fallback', pathParams: { stationId: '' }, queryParams: {}, headers: {} },
      assertions: [
        { type: 'status', expected: 200 },
        { type: 'schema', schema: { type: 'object' }, dialect: 'openapi-3.0' },
      ],
      requiresReview: true,
      rationale: 'positive baseline; needs review: required path.stationId has no example, default or enum value',
    },
    {
      id: 'tc_fedcba9876543210',
      operationId: 'getStation',
      category: 'negative',
      request: { operationId: 'getStation', environmentId: 'charge-fallback', pathParams: { stationId: 'a' }, queryParams: { page_size: '101' }, headers: {} },
      assertions: [],
      requiresReview: false,
      rationale: 'page_size above maximum 100',
    },
  ],
  warnings: [{ code: 'synthetic-pairwise', message: 'operation getStation has 0 bounded documented factors; showing labelled synthetic fixture, not a Charge schema' }],
  pairwise: {
    source: 'synthetic-fixture',
    label: 'FALLBACK — synthetic pairwise demo (A/B/C over {0,1}); NOT a Charge schema',
    factors: ['A', 'B', 'C'].map((name) => ({ name, values: ['0', '1'] })),
    rows: [
      ['0', '0', '0'],
      ['0', '1', '1'],
      ['1', '0', '1'],
      ['1', '1', '0'],
    ],
    required: 12,
    covered: 12,
    missing: [],
  },
  truncated: false,
};

const runResult = (over: Partial<TestRunResult> & Pick<TestRunResult, 'testCaseId' | 'verdict'>): TestRunResult => ({
  operationId: 'getStation',
  category: 'positive',
  method: 'GET',
  path: '/fallback/v1/stations/{stationId}',
  reviewed: false,
  intentionalFailure: false,
  durationMs: 3.2,
  assertionResults: [],
  ...over,
});
const evidence = { method: 'GET' as const, url: 'http://127.0.0.1:4010/fallback/v1/stations', statusCode: 200, contentType: 'application/json', safeHeaders: {}, bodyKind: 'json' as const };

/** One result of each verdict plus the labelled CH-07 demo row. FALLBACK data. */
export const runDetail: TestRunDetail = {
  id: 'run_0123456789abcdef',
  results: [
    runResult({
      testCaseId: 'tc_pass',
      verdict: 'passed',
      statusCode: 200,
      evidence,
      assertionResults: [
        { type: 'status', passed: true, message: 'Status is 200' },
        { type: 'schema', passed: true, message: 'Body matches the schema' },
      ],
    }),
    runResult({
      testCaseId: 'tc_fail',
      verdict: 'failed',
      statusCode: 500,
      evidence: { ...evidence, statusCode: 500 },
      assertionResults: [{ type: 'status', passed: false, message: 'Expected status 200, got 500' }],
    }),
    runResult({ testCaseId: 'tc_error', verdict: 'error', errorCode: 'VALIDATION_FAILED', message: 'Invalid path parameter value', reviewed: true }),
    runResult({ testCaseId: 'tc_skip', verdict: 'skipped', skipReason: 'not-reviewed', message: 'Case needs review and was not marked reviewed', durationMs: 0 }),
    runResult({
      testCaseId: 'tc_demo',
      verdict: 'failed',
      intentionalFailure: true,
      statusCode: 200,
      evidence,
      assertionResults: [{ type: 'status', passed: false, message: 'Expected status 418, got 200' }],
    }),
  ],
  passed: 1,
  failed: 2,
  errors: 1,
  skipped: 1,
  collectionId: 'col_1',
  environmentId: 'charge-fallback',
  status: 'completed',
  startedAt: '2026-12-16T10:00:00.000Z',
  finishedAt: '2026-12-16T10:00:01.000Z',
  durationMs: 41.5,
  limits: { maxCases: 20, runTimeoutMs: 60_000, retries: 0, sequential: true },
  report: {
    counts: { passed: 1, failed: 2, errors: 1, skipped: 1, total: 5 },
    passRate: { numerator: 1, denominator: 4, value: 0.25 },
    failedTests: 2,
    failedAssertions: 2,
    intentionalFailures: 1,
    durationMs: 41.5,
    timedOut: false,
    operationCoverage: {
      executed: 1,
      imported: 2,
      value: 0.5,
      executedOperationIds: ['getStation'],
      scope: 'collection-imported-operations',
      scopeLabel: 'Unique operations with an HTTP response / all 2 operations imported in collection "FALLBACK Charge-like"',
    },
    dataSource: { kind: 'fallback', label: 'FALLBACK — synthetic local fixture, not Charge (Charge-like synthetic FALLBACK (local))', environmentId: 'charge-fallback', environmentLabel: 'Charge-like synthetic FALLBACK (local)' },
    specSource: 'synthetic',
  },
};

export const timedOutRunDetail: TestRunDetail = {
  ...runDetail,
  status: 'timed-out',
  report: { ...runDetail.report, timedOut: true },
};

export const exportResponse: ExportPlaywrightResponse = {
  filename: 'studio-charge-fallback-col-1.spec.ts',
  source: "// FALLBACK: synthetic data served by the local fixture, not Charge.\n// <script>alert(1)</script>\ntest('x', async () => {});\n",
  environmentId: 'charge-fallback',
  dataSource: 'fallback',
  approvedEnvironments: [{ id: 'charge-fallback', origin: 'http://127.0.0.1:4010', allowedMethods: ['GET'], verification: 'synthetic-fallback' }],
  cases: [
    {
      caseId: 'tc_fedcba9876543210',
      operationId: 'getStation',
      title: 'tc_fedcba9876543210 GET /fallback/v1/stations/{stationId} [positive]',
      method: 'GET',
      pathTemplate: '/fallback/v1/stations/{stationId}',
      status: 'exported',
      intentionalFailure: false,
      requiresAuth: false,
      assertions: [{ type: 'status', mode: 'checked' }],
    },
    {
      caseId: 'tc_0123456789abcdef',
      operationId: 'getStation',
      title: 'tc_0123456789abcdef GET /fallback/v1/stations/{stationId} [positive]',
      method: 'GET',
      pathTemplate: '/fallback/v1/stations/{stationId}',
      status: 'skipped',
      reason: 'not-reviewed',
      intentionalFailure: false,
      requiresAuth: false,
      assertions: [],
    },
  ],
  warnings: ['tc_0123456789abcdef: skipped (not-reviewed): Case needs review and was not marked reviewed'],
  setup: {
    dependencies: ['@playwright/test@1.66.0', 'ajv@8.20.0'],
    envVars: [
      { name: 'STUDIO_ENVIRONMENT_ID', required: false, description: 'Target environment. Default charge-fallback.' },
      { name: 'STUDIO_BEARER_TOKEN', required: true, description: 'Bearer token for operations that need authentication.' },
    ],
    command: 'STUDIO_ENVIRONMENT_ID=charge-fallback npx playwright test studio-charge-fallback-col-1.spec.ts',
    notes: ['The suite is API-only: no browser is needed.'],
  },
};

/** MOCK fixtures: deterministic stand-ins for the server's mock provider, never model output. */
export const aiMockStatus: AiStatusResponse = {
  mode: 'mock',
  label: 'MOCK',
  available: true,
  provider: { id: 'mock', label: 'Mock (deterministic, not an AI model)' },
  actions: ['failure-analysis', 'coverage-suggestions'],
  limitations: ['Mock output is deterministic and not produced by an AI model', 'Proposals need review before they can run; assistance never executes a request'],
};

export const aiDisabledStatus: AiStatusResponse = {
  mode: 'disabled',
  label: 'DISABLED',
  available: false,
  provider: null,
  actions: [],
  limitations: ['AI is disabled (AI_MODE=disabled); nothing is sent', 'The context preview still works'],
};

export const aiCoverageContext: AiAssistResponse['context'] = {
  kind: 'coverage-suggestions',
  environmentId: 'charge-fallback',
  operation: {
    operationId: 'getStation',
    method: 'GET',
    path: '/fallback/v1/stations/{stationId}',
    requiresAuth: false,
    hasRequestBody: false,
    parameters: [{ name: 'stationId', in: 'path', required: true, constraints: { type: 'string' } }],
    documentedStatusCodes: [200, 404],
  },
};

export const aiPreview: AiContextPreviewResponse = { mode: 'mock', label: 'MOCK', context: aiCoverageContext };

export const aiAssistResponse: AiAssistResponse = {
  action: 'coverage-suggestions',
  mode: 'mock',
  label: 'MOCK',
  context: aiCoverageContext,
  summary: 'MOCK coverage suggestions for GET /fallback/v1/stations/{stationId}: 2 suggestion(s), 1 proposed test(s)',
  suggestions: ['MOCK: consider boundary values for path.stationId (type string)', 'MOCK: documented status codes: 200, 404'],
  proposedTests: [
    {
      id: 'ai_0123456789abcdef',
      operationId: 'getStation',
      category: 'positive',
      request: { operationId: 'getStation', environmentId: 'charge-fallback', pathParams: { stationId: 'mock' }, queryParams: {}, headers: {} },
      assertions: [{ type: 'status', expected: 200 }],
      requiresReview: true,
      rationale: 'MOCK: positive case expecting documented status 200',
    },
  ],
  rejected: [{ index: 1, reason: 'Proposals may not set headers' }],
};

const SUITE_TIME = '2026-12-16T00:00:00.000Z';

/** A stored case of `col_1`; ids are `tcr_` + 16 hex digits. FALLBACK data. */
export const storedCase = (over: Partial<StoredTestCase> & Pick<StoredTestCase, 'id'>): StoredTestCase => ({
  operationId: 'getStation',
  category: 'positive',
  request: { operationId: 'getStation', environmentId: 'charge-fallback', pathParams: { stationId: 'fallback-station-001' }, queryParams: {}, headers: {} },
  assertions: [{ type: 'status', expected: 200 }],
  requiresReview: false,
  rationale: 'positive baseline',
  collectionId: 'col_1',
  name: `Case ${over.id}`,
  description: '',
  notes: '',
  origin: 'generated',
  generation: { kind: 'designer', generatedCaseId: 'tc_0123456789abcdef', environmentId: 'charge-fallback', categories: ['positive'], generatedAt: SUITE_TIME },
  duplicatedFrom: null,
  authIntent: 'none',
  preconditions: [],
  reviewStatus: 'not-required',
  revision: 1,
  createdAt: SUITE_TIME,
  updatedAt: SUITE_TIME,
  approvedAt: null,
  approvedRevision: null,
  modified: false,
  hasGeneratedBaseline: true,
  validation: { valid: true, draft: false, issues: [] },
  ...over,
});

export const caseListResponse = (testCases: StoredTestCase[]): TestCaseListResponse => ({
  collectionId: 'col_1',
  storage: 'in-memory',
  total: testCases.length,
  testCases,
  generation: [],
});

/** Eligibility of one stored case, as the preflight reports it. */
export const caseEligibility = (c: StoredTestCase, over: Partial<CaseEligibility> = {}): CaseEligibility => ({
  ref: { id: c.id, revision: c.revision },
  name: c.name,
  origin: c.origin,
  operationId: c.operationId,
  method: 'GET',
  path: '/fallback/v1/stations/{stationId}',
  category: c.category,
  requiresAuth: false,
  stateChanging: false,
  executable: true,
  needsConfirmation: false,
  buckets: [],
  reasons: [],
  credentialRef: null,
  authIntent: c.authIntent,
  ...over,
});

export const preflightResponse = (cases: CaseEligibility[], selected = 0): PreflightResponse => {
  const inBucket = (b: EligibilityBucket): number => cases.filter((c) => c.buckets.includes(b)).length;
  return {
    collectionId: 'col_1',
    environment: { id: 'charge-fallback', label: 'Charge fallback', mode: 'offline', verification: 'synthetic-fallback', allowedMethods: ['GET'] },
    storage: 'in-memory',
    summary: {
      total: cases.length,
      selected,
      executable: cases.filter((c) => c.executable).length,
      reviewRequired: inBucket('review-required'),
      authBlocked: inBucket('auth-blocked'),
      policyBlocked: inBucket('policy-blocked'),
      unresolvedPrecondition: inBucket('unresolved-precondition'),
      invalid: inBucket('invalid'),
      stale: inBucket('stale'),
      protectedOps: 0,
      stateChangingOps: 0,
      stateChangingCases: 0,
      missingCredentials: [],
      missingApprovals: 0,
    },
    cases,
    eligibleRefs: cases.filter((c) => c.executable).map((c) => c.ref),
    confirmationRequired: cases.filter((c) => c.needsConfirmation).map((c) => c.ref),
    limits: { maxCasesPerRun: 20, runTimeoutMs: 30000, maxStoredRuns: 20, retries: 0, sequential: true, maxBatches: 50 },
    batchPlan: { required: false, batchSize: 20, batches: [], message: '' },
    warnings: [],
  };
};
