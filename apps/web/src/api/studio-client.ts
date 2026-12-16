import {
  AiAssistResponseSchema,
  AuthProfileStatusSchema,
  AuthProfilesResponseSchema,
  AuthStatusResponseSchema,
  BulkGenerateTestsResponseSchema,
  DisconnectResponseSchema,
  OperationAuthResponseSchema,
  PreflightResponseSchema,
  RunListResponseSchema,
  TestCaseDeleteResponseSchema,
  TestCaseListResponseSchema,
  TestCaseResponseSchema,
  TestCaseValidateResponseSchema,
  AiContextPreviewResponseSchema,
  AiStatusResponseSchema,
  ApiCollectionSchema,
  CollectionListResponseSchema,
  CredentialListResponseSchema,
  EnvironmentListResponseSchema,
  ErrorEnvelopeSchema,
  ExecutionResultSchema,
  ExportPlaywrightResponseSchema,
  GenerateTestsResponseSchema,
  ImportResponseSchema,
  TestRunDetailSchema,
  type AiAssistRequest,
  type AiAssistResponse,
  type AiContextPreviewResponse,
  type AiStatusResponse,
  type ApiCollection,
  type AuthIntent,
  type AuthProfileStatus,
  type AuthProfilesResponse,
  type AuthStatusResponse,
  type AuthenticateRequest,
  type BulkGenerateTestsRequest,
  type BulkGenerateTestsResponse,
  type DisconnectRequest,
  type DisconnectResponse,
  type ExportStoredRequest,
  type OperationAuthResponse,
  type PreflightRequest,
  type PreflightResponse,
  type RunListResponse,
  type RunStoredTestsRequest,
  type TestCaseDeleteResponse,
  type TestCaseDraft,
  type TestCaseListQuery,
  type TestCaseListResponse,
  type TestCaseResponse,
  type TestCaseRevisionRequest,
  type TestCaseUpdateRequest,
  type TestCaseValidateResponse,
  type CollectionSummary,
  type CredentialRefSummary,
  type EnvironmentSummary,
  type ExecuteRequest,
  type ExecutionResult,
  type ExportPlaywrightRequest,
  type ExportPlaywrightResponse,
  type GenerateTestsRequest,
  type GenerateTestsResponse,
  type ImportRequest,
  type ImportResponse,
  type RunTestsRequest,
  type TestRunDetail,
} from '@studio/contracts';
import type { ZodType } from 'zod';

export interface ClientError {
  code: string;
  message: string;
  reason?: string;
  details?: { path: string; message: string }[];
}
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ClientError };

type FetchImpl = typeof fetch;

async function call<T>(fetchImpl: FetchImpl, path: string, schema: ZodType<T>, init?: RequestInit): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetchImpl(`/api${path}`, init);
  } catch {
    return { ok: false, error: { code: 'NETWORK', message: 'Backend unreachable' } };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: { code: 'BAD_RESPONSE', message: `Unexpected response (HTTP ${res.status})` } };
  }
  if (res.ok) {
    const parsed = schema.safeParse(body);
    if (parsed.success) return { ok: true, data: parsed.data };
    return { ok: false, error: { code: 'BAD_RESPONSE', message: 'Unexpected response shape' } };
  }
  const envelope = ErrorEnvelopeSchema.safeParse(body);
  if (envelope.success) {
    const { code, message, details, reason } = envelope.data.error;
    return { ok: false, error: { code, message, ...(reason === undefined ? {} : { reason }), ...(details === undefined ? {} : { details }) } };
  }
  return { ok: false, error: { code: 'BAD_RESPONSE', message: `Backend returned HTTP ${res.status}` } };
}

const jsonPost = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const jsonWith = (method: 'PATCH', body: unknown): RequestInit => ({ ...jsonPost(body), method });

/** Builds `?a=b&...`, omitting undefined values; empty when nothing is set. */
function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  const s = q.toString();
  return s === '' ? '' : `?${s}`;
}

const seg = encodeURIComponent;

export function importSpec(req: ImportRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<ImportResponse>> {
  return call(fetchImpl, '/openapi/import', ImportResponseSchema, jsonPost(req));
}

export async function listCollections(fetchImpl: FetchImpl = fetch): Promise<ApiResult<CollectionSummary[]>> {
  const r = await call(fetchImpl, '/collections', CollectionListResponseSchema);
  return r.ok ? { ok: true, data: r.data.collections } : r;
}

export function getCollection(id: string, fetchImpl: FetchImpl = fetch): Promise<ApiResult<ApiCollection>> {
  return call(fetchImpl, `/collections/${encodeURIComponent(id)}`, ApiCollectionSchema);
}

export async function listEnvironments(fetchImpl: FetchImpl = fetch): Promise<ApiResult<EnvironmentSummary[]>> {
  const r = await call(fetchImpl, '/environments', EnvironmentListResponseSchema);
  return r.ok ? { ok: true, data: r.data.environments } : r;
}

export async function listCredentials(fetchImpl: FetchImpl = fetch): Promise<ApiResult<CredentialRefSummary[]>> {
  const r = await call(fetchImpl, '/security/credentials', CredentialListResponseSchema);
  return r.ok ? { ok: true, data: r.data.credentials } : r;
}

export function executeRequest(req: ExecuteRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<ExecutionResult>> {
  return call(fetchImpl, '/requests/execute', ExecutionResultSchema, jsonPost(req));
}

export function generateTests(req: GenerateTestsRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<GenerateTestsResponse>> {
  return call(fetchImpl, '/tests/generate', GenerateTestsResponseSchema, jsonPost(req));
}

export function runTests(req: RunTestsRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestRunDetail>> {
  return call(fetchImpl, '/tests/run', TestRunDetailSchema, jsonPost(req));
}

export function exportPlaywright(req: ExportPlaywrightRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<ExportPlaywrightResponse>> {
  return call(fetchImpl, '/export/playwright', ExportPlaywrightResponseSchema, jsonPost(req));
}

export function getAiStatus(fetchImpl: FetchImpl = fetch): Promise<ApiResult<AiStatusResponse>> {
  return call(fetchImpl, '/ai/status', AiStatusResponseSchema);
}

/** "What is sent": the exact context an assist call would give the provider. Calls no provider. */
export function previewAiContext(req: AiAssistRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<AiContextPreviewResponse>> {
  return call(fetchImpl, '/ai/context', AiContextPreviewResponseSchema, jsonPost(req));
}

export function requestAiAssist(req: AiAssistRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<AiAssistResponse>> {
  return call(fetchImpl, '/ai/assist', AiAssistResponseSchema, jsonPost(req));
}

export function listAuthProfiles(fetchImpl: FetchImpl = fetch): Promise<ApiResult<AuthProfilesResponse>> {
  return call(fetchImpl, '/auth/profiles', AuthProfilesResponseSchema);
}

export function getAuthStatus(profileId?: string, fetchImpl: FetchImpl = fetch): Promise<ApiResult<AuthStatusResponse>> {
  return call(fetchImpl, `/auth/status${query({ profileId })}`, AuthStatusResponseSchema);
}

/** Sends ids only: the browser never holds a username, password or token. */
export function authenticate(req: AuthenticateRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<AuthProfileStatus>> {
  const body: AuthenticateRequest = { profileId: req.profileId, ...(req.collectionId === undefined ? {} : { collectionId: req.collectionId }) };
  return call(fetchImpl, '/auth/authenticate', AuthProfileStatusSchema, jsonPost(body));
}

export function disconnect(req: DisconnectRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<DisconnectResponse>> {
  return call(fetchImpl, '/auth/disconnect', DisconnectResponseSchema, jsonPost({ profileId: req.profileId }));
}

export function getOperationAuth(
  q: { collectionId: string; environmentId: string; credentialRef?: string | undefined; authIntent?: AuthIntent | undefined },
  fetchImpl: FetchImpl = fetch,
): Promise<ApiResult<OperationAuthResponse>> {
  return call(fetchImpl, `/auth/operations${query(q)}`, OperationAuthResponseSchema);
}

export function listTestCases(q: TestCaseListQuery, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestCaseListResponse>> {
  return call(fetchImpl, `/tests${query(q)}`, TestCaseListResponseSchema);
}

export function getTestCase(id: string, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestCaseResponse>> {
  return call(fetchImpl, `/tests/${seg(id)}`, TestCaseResponseSchema);
}

export function createTestCase(d: TestCaseDraft, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestCaseResponse>> {
  return call(fetchImpl, '/tests', TestCaseResponseSchema, jsonPost(d));
}

export function validateTestCase(d: TestCaseDraft, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestCaseValidateResponse>> {
  return call(fetchImpl, '/tests/validate', TestCaseValidateResponseSchema, jsonPost(d));
}

export function updateTestCase(id: string, req: TestCaseUpdateRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestCaseResponse>> {
  return call(fetchImpl, `/tests/${seg(id)}`, TestCaseResponseSchema, jsonWith('PATCH', req));
}

export function deleteTestCase(id: string, expectedRevision: number, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestCaseDeleteResponse>> {
  return call(fetchImpl, `/tests/${seg(id)}${query({ expectedRevision })}`, TestCaseDeleteResponseSchema, { method: 'DELETE' });
}

export function duplicateTestCase(id: string, req: TestCaseRevisionRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestCaseResponse>> {
  return call(fetchImpl, `/tests/${seg(id)}/duplicate`, TestCaseResponseSchema, jsonPost(req));
}

export function approveTestCase(id: string, req: TestCaseRevisionRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestCaseResponse>> {
  return call(fetchImpl, `/tests/${seg(id)}/approve`, TestCaseResponseSchema, jsonPost(req));
}

export function resetTestCase(id: string, req: TestCaseRevisionRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestCaseResponse>> {
  return call(fetchImpl, `/tests/${seg(id)}/reset`, TestCaseResponseSchema, jsonPost(req));
}

export function bulkGenerateTests(req: BulkGenerateTestsRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<BulkGenerateTestsResponse>> {
  return call(fetchImpl, '/tests/generate', BulkGenerateTestsResponseSchema, jsonPost(req));
}

export function preflightTests(req: PreflightRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<PreflightResponse>> {
  return call(fetchImpl, '/tests/preflight', PreflightResponseSchema, jsonPost(req));
}

export function runStoredTests(req: RunStoredTestsRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestRunDetail>> {
  return call(fetchImpl, '/tests/run', TestRunDetailSchema, jsonPost(req));
}

export function listRuns(fetchImpl: FetchImpl = fetch): Promise<ApiResult<RunListResponse>> {
  return call(fetchImpl, '/runs', RunListResponseSchema);
}

export function getRun(id: string, fetchImpl: FetchImpl = fetch): Promise<ApiResult<TestRunDetail>> {
  return call(fetchImpl, `/runs/${seg(id)}`, TestRunDetailSchema);
}

export function exportStoredPlaywright(req: ExportStoredRequest, fetchImpl: FetchImpl = fetch): Promise<ApiResult<ExportPlaywrightResponse>> {
  return call(fetchImpl, '/export/playwright', ExportPlaywrightResponseSchema, jsonPost(req));
}

export function adoptProposal(
  req: { collectionId: string; proposalId: string; environmentId: string },
  fetchImpl: FetchImpl = fetch,
): Promise<ApiResult<TestCaseResponse>> {
  return call(fetchImpl, '/tests/from-proposal', TestCaseResponseSchema, jsonPost(req));
}
