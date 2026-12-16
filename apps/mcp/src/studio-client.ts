import {
  ApiCollectionSchema,
  CollectionListResponseSchema,
  EnvironmentListResponseSchema,
  ErrorEnvelopeSchema,
  ExportPlaywrightResponseSchema,
  GenerateTestsResponseSchema,
  HealthResponseSchema,
  RunListResponseSchema,
  TestCaseSchema,
  TestRunDetailSchema,
  type ApiCollection,
  type CollectionListResponse,
  type EnvironmentListResponse,
  type ExportPlaywrightResponse,
  type GenerateTestsRequest,
  type GenerateTestsResponse,
  type HealthResponse,
  type RunListResponse,
  type TestCase,
  type TestRunDetail,
} from '@studio/contracts';
import type { ZodType } from 'zod';

export const MAX_STUDIO_RESPONSE_BYTES = 4_194_304;

export type StudioError = { code: string; message: string };
export type StudioResult<T> = { ok: true; data: T } | { ok: false; error: StudioError };
export type McpRunRequest = { collectionId: string; environmentId: string; cases: TestCase[] };

export interface StudioClient {
  readonly baseUrl: string;
  health(): Promise<StudioResult<HealthResponse>>;
  listCollections(): Promise<StudioResult<CollectionListResponse>>;
  getCollection(id: string): Promise<StudioResult<ApiCollection>>;
  listEnvironments(): Promise<StudioResult<EnvironmentListResponse>>;
  generateTests(req: GenerateTestsRequest): Promise<StudioResult<GenerateTestsResponse>>;
  runTests(req: McpRunRequest): Promise<StudioResult<TestRunDetail>>;
  listRuns(): Promise<StudioResult<RunListResponse>>;
  getRun(id: string): Promise<StudioResult<TestRunDetail>>;
  exportPlaywright(req: McpRunRequest): Promise<StudioResult<ExportPlaywrightResponse>>;
}

/** Only the three request keys and the contract's case keys leave this process; anything else on the input is dropped. */
const runBody = (req: McpRunRequest): McpRunRequest => ({
  collectionId: req.collectionId,
  environmentId: req.environmentId,
  cases: req.cases.map((c) => TestCaseSchema.parse(c)),
});

const fail = (code: string, message: string): { ok: false; error: StudioError } => ({ ok: false, error: { code, message } });

/** The only outbound path of the MCP server: the loopback Studio API at `baseUrl`. */
export function createStudioClient(opts: { baseUrl: string; fetchImpl?: typeof fetch; timeoutMs?: number; runTimeoutMs?: number }): StudioClient {
  const { baseUrl } = opts;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const runTimeoutMs = opts.runTimeoutMs ?? 75_000;

  async function call<T>(path: string, schema: ZodType<T>, body?: unknown, limitMs = timeoutMs): Promise<StudioResult<T>> {
    let status: number;
    let ok: boolean;
    let text: string;
    try {
      const res = await fetchImpl(`${baseUrl}/api${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(limitMs),
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      ({ status, ok } = res);
      text = await res.text();
    } catch {
      return fail('STUDIO_UNREACHABLE', `Qtek API Studio is not reachable at ${baseUrl}. Start it with npm run dev.`);
    }
    if (text.length > MAX_STUDIO_RESPONSE_BYTES) return fail('RESPONSE_TOO_LARGE', 'Studio response is too large');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    if (ok) {
      const parsed = schema.safeParse(json);
      return parsed.success ? { ok: true, data: parsed.data } : fail('BAD_RESPONSE', 'Studio returned an unexpected response');
    }
    const envelope = ErrorEnvelopeSchema.safeParse(json);
    return envelope.success
      ? fail(envelope.data.error.code, envelope.data.error.message)
      : fail('BAD_RESPONSE', `Studio returned HTTP ${status}`);
  }

  return {
    baseUrl,
    health: () => call('/health', HealthResponseSchema),
    listCollections: () => call('/collections', CollectionListResponseSchema),
    getCollection: (id) => call(`/collections/${encodeURIComponent(id)}`, ApiCollectionSchema),
    listEnvironments: () => call('/environments', EnvironmentListResponseSchema),
    generateTests: (req) => call('/tests/generate', GenerateTestsResponseSchema, req),
    runTests: async (req) => call('/tests/run', TestRunDetailSchema, runBody(req), runTimeoutMs),
    listRuns: () => call('/runs', RunListResponseSchema),
    getRun: (id) => call(`/runs/${encodeURIComponent(id)}`, TestRunDetailSchema),
    exportPlaywright: async (req) => call('/export/playwright', ExportPlaywrightResponseSchema, runBody(req)),
  };
}
