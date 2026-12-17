import {
  CollectionProvenanceSchema,
  DataSourceSchema,
  EnvironmentSummarySchema,
  ExportCaseSchema,
  ExportSetupSchema,
  HttpMethodSchema,
  TestCategorySchema,
  type ApiCollection,
  type ApiOperation,
  type Assertion,
  type CollectionListResponse,
  type EnvironmentListResponse,
  type ExportPlaywrightResponse,
  type GenerateTestsResponse,
  type RunListResponse,
  type TestRunDetail,
  type TestRunResult,
} from '@studio/contracts';
import { z } from 'zod';
import {
  ConstraintsSchema,
  MAX_EXPORT_SOURCE_CHARS,
  MAX_LIST,
  MAX_MESSAGE,
  MAX_PARAMETERS,
  MAX_TEXT,
  ResultTooLargeError,
  constraintsOf,
  contextText,
} from './sanitize.js';

const MAX_STATUS_CODES = 20;
const MAX_ASSERTIONS = 20;
const MAX_WARNINGS = 50;
/** Ids are sent back by the client, so they are cut only at the input limits. */
const MAX_ID = 128;
const MAX_OPERATION_ID = 256;

const text = (value: string): string => contextText(value, MAX_TEXT);
const message = (value: string): string => contextText(value, MAX_MESSAGE);
const id = (value: string): string => contextText(value, MAX_ID);
const operationIdOf = (value: string): string => contextText(value, MAX_OPERATION_ID);

const Count = z.number().int().nonnegative();
const CountsSchema = z.object({ passed: Count, failed: Count, errors: Count, skipped: Count }).strict();
const countsOf = (r: z.infer<typeof CountsSchema>): z.infer<typeof CountsSchema> => ({
  passed: r.passed,
  failed: r.failed,
  errors: r.errors,
  skipped: r.skipped,
});

export const CollectionListViewSchema = z
  .object({
    collections: z.array(
      z
        .object({ id: z.string(), title: z.string(), version: z.string(), operationCount: Count, dataClass: CollectionProvenanceSchema.shape.dataClass })
        .strict(),
    ),
  })
  .strict();

export function collectionListView(res: CollectionListResponse): z.infer<typeof CollectionListViewSchema> {
  return CollectionListViewSchema.parse({
    collections: res.collections.slice(0, MAX_LIST).map((c) => ({
      id: id(c.id),
      title: text(c.title),
      version: text(c.version),
      operationCount: c.operationCount,
      dataClass: c.provenance.dataClass,
    })),
  });
}

export const OperationListViewSchema = z
  .object({
    collectionId: z.string(),
    operations: z.array(
      z
        .object({
          operationId: z.string(),
          method: HttpMethodSchema,
          path: z.string(),
          summary: z.string().optional(),
          requiresAuth: z.boolean(),
          deprecated: z.boolean(),
          parameters: z.array(
            z.object({ name: z.string(), in: z.enum(['path', 'query']), required: z.boolean(), constraints: ConstraintsSchema }).strict(),
          ),
          documentedStatusCodes: z.array(z.number().int()),
        })
        .strict(),
    ),
  })
  .strict();

/** Header and cookie parameters, examples, defaults, descriptions, bodies, schemas and credentials never leave this function. */
function operationView(op: ApiOperation): z.infer<typeof OperationListViewSchema>['operations'][number] {
  return {
    operationId: operationIdOf(op.id),
    method: op.method,
    path: text(op.path),
    ...(op.summary === undefined ? {} : { summary: text(op.summary) }),
    requiresAuth: op.requiresAuth,
    deprecated: op.deprecated,
    parameters: op.parameters
      .flatMap((p) => (p.in === 'path' || p.in === 'query' ? [{ name: id(p.name), in: p.in, required: p.required, constraints: constraintsOf(p.schema) }] : []))
      .slice(0, MAX_PARAMETERS),
    documentedStatusCodes: Object.keys(op.responses)
      .filter((code) => /^\d{3}$/.test(code))
      .map(Number)
      .sort((a, b) => a - b)
      .slice(0, MAX_STATUS_CODES),
  };
}

export function operationListView(collection: ApiCollection): z.infer<typeof OperationListViewSchema> {
  return OperationListViewSchema.parse({
    collectionId: id(collection.id),
    operations: collection.operations.slice(0, MAX_LIST).map(operationView),
  });
}

export const EnvironmentListViewSchema = z.object({ environments: z.array(EnvironmentSummarySchema) }).strict();

export function environmentListView(res: EnvironmentListResponse): z.infer<typeof EnvironmentListViewSchema> {
  return EnvironmentListViewSchema.parse({
    environments: res.environments.slice(0, MAX_LIST).map((e) => ({
      id: id(e.id),
      label: text(e.label),
      status: e.status,
      verification: e.verification,
      mode: e.mode,
      ...(e.origin === undefined ? {} : { origin: text(e.origin) }),
      allowedMethods: e.allowedMethods,
    })),
  });
}

export const CaseListViewSchema = z
  .object({
    collectionId: z.string(),
    operationId: z.string(),
    environmentId: z.string(),
    dataClass: CollectionProvenanceSchema.shape.dataClass,
    truncated: z.boolean(),
    cases: z.array(
      z
        .object({
          caseId: z.string(),
          category: TestCategorySchema,
          requiresReview: z.boolean(),
          rationale: z.string(),
          pathParams: z.record(z.string(), z.string()),
          queryParams: z.record(z.string(), z.string()),
          headerNames: z.array(z.string()),
          hasBody: z.boolean(),
          assertions: z.array(z.object({ type: z.string(), summary: z.string() }).strict()),
        })
        .strict(),
    ),
    warnings: z.array(z.object({ code: z.string(), message: z.string(), caseId: z.string().optional() }).strict()).max(MAX_WARNINGS),
  })
  .strict();

/** Expected values and schemas are left out: they can quote spec examples and bodies. */
function assertionSummary(a: Assertion): string {
  switch (a.type) {
    case 'status':
      return `status is ${a.expected}`;
    case 'json-exists':
      return text(`JSON value exists at ${a.path}`);
    case 'json-equals':
      return text(`JSON value at ${a.path} equals the expected value`);
    case 'schema':
      return 'response matches the documented schema';
  }
}

const params = (record: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(record)
      .slice(0, MAX_PARAMETERS)
      .map(([name, value]) => [id(name), text(value)]),
  );

export function caseListView(res: GenerateTestsResponse): z.infer<typeof CaseListViewSchema> {
  return CaseListViewSchema.parse({
    collectionId: id(res.collectionId),
    operationId: operationIdOf(res.operationId),
    environmentId: id(res.environmentId),
    dataClass: res.dataClass,
    truncated: res.truncated,
    cases: res.cases.map((c) => ({
      caseId: id(c.id),
      category: c.category,
      requiresReview: c.requiresReview,
      rationale: message(c.rationale),
      pathParams: params(c.request.pathParams),
      queryParams: params(c.request.queryParams),
      headerNames: Object.keys(c.request.headers).slice(0, MAX_PARAMETERS).map(id),
      hasBody: c.request.body !== undefined,
      assertions: c.assertions.slice(0, MAX_ASSERTIONS).map((a) => ({ type: a.type, summary: assertionSummary(a) })),
    })),
    warnings: res.warnings.slice(0, MAX_WARNINGS).map((w) => ({
      code: w.code,
      message: message(w.message),
      ...(w.caseId === undefined ? {} : { caseId: id(w.caseId) }),
    })),
  });
}

const RunStatusSchema = z.enum(['completed', 'timed-out']);

export const RunListViewSchema = z
  .object({
    runs: z.array(
      z
        .object({
          runId: z.string(),
          status: RunStatusSchema,
          collectionId: z.string(),
          environmentId: z.string(),
          startedAt: z.string(),
          finishedAt: z.string(),
          counts: CountsSchema,
        })
        .strict(),
    ),
  })
  .strict();

export function runListView(res: RunListResponse): z.infer<typeof RunListViewSchema> {
  return RunListViewSchema.parse({
    runs: res.runs.map((r) => ({
      runId: r.id,
      status: r.status,
      collectionId: id(r.collectionId),
      environmentId: id(r.environmentId),
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      counts: countsOf(r.counts),
    })),
  });
}

const ResultViewSchema = z
  .object({
    testCaseId: z.string(),
    operationId: z.string(),
    category: TestCategorySchema,
    method: HttpMethodSchema,
    path: z.string(),
    verdict: z.enum(['passed', 'failed', 'error', 'skipped']),
    statusCode: z.number().int().optional(),
    durationMs: z.number().nonnegative(),
    reviewed: z.boolean(),
    intentionalFailure: z.boolean(),
    skipReason: z.string().optional(),
    errorCode: z.string().optional(),
    message: z.string().optional(),
    assertions: z.array(z.object({ type: z.string(), passed: z.boolean(), message: z.string().optional() }).strict()),
    evidence: z
      .object({
        statusCode: z.number().int().optional(),
        contentType: z.string().nullable(),
        bodyKind: z.string(),
        redirectBlocked: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const RunViewSchema = z
  .object({
    runId: z.string(),
    status: RunStatusSchema,
    collectionId: z.string(),
    environmentId: z.string(),
    counts: CountsSchema,
    passRate: z.number().nullable(),
    durationMs: z.number().nonnegative(),
    results: z.array(ResultViewSchema),
  })
  .strict();

/** The evidence URL and safe headers are left out. */
function resultView(r: TestRunResult): z.infer<typeof ResultViewSchema> {
  const { evidence } = r;
  return {
    testCaseId: id(r.testCaseId),
    operationId: operationIdOf(r.operationId),
    category: r.category,
    method: r.method,
    path: text(r.path),
    verdict: r.verdict,
    ...(r.statusCode === undefined ? {} : { statusCode: r.statusCode }),
    durationMs: r.durationMs,
    reviewed: r.reviewed,
    intentionalFailure: r.intentionalFailure,
    ...(r.skipReason === undefined ? {} : { skipReason: r.skipReason }),
    ...(r.errorCode === undefined ? {} : { errorCode: r.errorCode }),
    ...(r.message === undefined ? {} : { message: message(r.message) }),
    assertions: r.assertionResults.slice(0, MAX_ASSERTIONS).map((a) => ({
      type: contextText(a.type, 32),
      passed: a.passed,
      ...(a.message === undefined ? {} : { message: message(a.message) }),
    })),
    ...(evidence === undefined
      ? {}
      : {
          evidence: {
            ...(evidence.statusCode === undefined ? {} : { statusCode: evidence.statusCode }),
            contentType: evidence.contentType === null ? null : text(evidence.contentType),
            bodyKind: evidence.bodyKind,
            ...(evidence.redirectBlocked === undefined ? {} : { redirectBlocked: evidence.redirectBlocked }),
          },
        }),
  };
}

export function runView(run: TestRunDetail): z.infer<typeof RunViewSchema> {
  return RunViewSchema.parse({
    runId: run.id,
    status: run.status,
    collectionId: id(run.collectionId),
    environmentId: id(run.environmentId),
    counts: countsOf(run),
    passRate: run.report.passRate.value,
    durationMs: run.durationMs,
    results: run.results.map(resultView),
  });
}

export const ExportViewSchema = z
  .object({
    filename: z.string(),
    environmentId: z.string(),
    dataSource: DataSourceSchema,
    cases: z.array(ExportCaseSchema.pick({ caseId: true, status: true, reason: true }).strict()),
    warnings: z.array(z.string()),
    setup: ExportSetupSchema,
    source: z.string(),
  })
  .strict();

export function exportView(res: ExportPlaywrightResponse): z.infer<typeof ExportViewSchema> {
  // A cut spec is broken: the source is returned whole or not at all.
  if (res.source.length > MAX_EXPORT_SOURCE_CHARS) throw new ResultTooLargeError('Export source too large');
  return ExportViewSchema.parse({
    filename: res.filename,
    environmentId: id(res.environmentId),
    dataSource: res.dataSource,
    cases: res.cases.map((c) => ({ caseId: id(c.caseId), status: c.status, ...(c.reason === undefined ? {} : { reason: c.reason }) })),
    warnings: res.warnings.map((w) => contextText(w, 500)),
    setup: {
      dependencies: res.setup.dependencies.map(text),
      envVars: res.setup.envVars.map((v) => ({ name: v.name, required: v.required, description: message(v.description) })),
      command: message(res.setup.command),
      notes: res.setup.notes.map((n) => contextText(n, 500)),
    },
    source: res.source,
  });
}
