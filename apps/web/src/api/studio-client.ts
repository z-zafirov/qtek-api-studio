import {
  AiAssistResponseSchema,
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
    const { code, message, details } = envelope.data.error;
    return { ok: false, error: { code, message, ...(details === undefined ? {} : { details }) } };
  }
  return { ok: false, error: { code: 'BAD_RESPONSE', message: `Backend returned HTTP ${res.status}` } };
}

const jsonPost = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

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
