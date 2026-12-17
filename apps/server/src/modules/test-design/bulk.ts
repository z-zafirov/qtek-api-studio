import {
  GENERATION_TIME_BUDGET_MS,
  MAX_CASES_PER_GENERATION,
  MAX_OPERATIONS_PER_GENERATION,
  MAX_WARNINGS_PER_OPERATION_RESULT,
  type ApiOperation,
  type BulkGenerateTestsRequest,
  type BulkGenerateTestsResponse,
  type DesignWarning,
  type GenerateTestsResponse,
  type OperationGenerationResult,
  type StoredTestCase,
  type TargetConfig,
  type TestCategory,
} from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import type { TestCaseService } from '../test-cases/service.js';
import { designTests } from './index.js';
import { mergeGeneratedCases, type MergeOutcome } from './merge.js';
import type { SyntheticPairwiseFixture } from './synthetic-fixture.js';

export interface BulkGenerateDeps {
  collections: CollectionStore;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
  testCases: TestCaseService;
  /** Milliseconds; duration and time budget only. */
  clock: () => number;
  /** Wall clock for `generatedAt`; defaults to the current time. */
  now?: () => Date;
  /** Wired by the runner plan; absent means `summary.currentlyEligible` is null. */
  isCurrentlyEligible?: (c: StoredTestCase) => boolean;
  /** Test seam; defaults to `designTests`. */
  design?: typeof designTests;
}

const CATEGORIES: readonly TestCategory[] = ['positive', 'negative', 'boundary', 'pairwise'];
const MAX_REASON_LENGTH = 300;
const MAX_ERROR_DETAILS = 20;

const emptyCounts = (): Record<TestCategory, number> => ({ positive: 0, negative: 0, boundary: 0, pairwise: 0 });

function cappedWarnings(warnings: readonly DesignWarning[]): DesignWarning[] {
  if (warnings.length <= MAX_WARNINGS_PER_OPERATION_RESULT) return [...warnings];
  return [
    ...warnings.slice(0, MAX_WARNINGS_PER_OPERATION_RESULT),
    { code: 'warnings-truncated', message: `${warnings.length - MAX_WARNINGS_PER_OPERATION_RESULT} further warnings were omitted` },
  ];
}

function baseResult(op: ApiOperation): OperationGenerationResult {
  return {
    operationId: op.id,
    method: op.method,
    path: op.path,
    status: 'deferred',
    generated: 0,
    created: 0,
    refreshed: 0,
    unchanged: 0,
    duplicates: 0,
    keptModified: 0,
    skippedDeleted: 0,
    replaced: 0,
    perCategory: emptyCounts(),
    reviewRequired: 0,
    truncated: false,
    caseIds: [],
    warnings: [],
  };
}

const deferred = (op: ApiOperation, reason: string): OperationGenerationResult => ({ ...baseResult(op), status: 'deferred', reason });

function resolveScope(req: BulkGenerateTestsRequest, operations: readonly ApiOperation[]): ApiOperation[] {
  const { scope } = req;
  if (scope.kind === 'collection') return [...operations];
  if (scope.kind === 'tag') {
    const found = operations.filter((o) => o.tags.includes(scope.tag));
    if (found.length === 0) throw new AppError(400, 'VALIDATION_FAILED', `No operation has tag ${scope.tag}`);
    return found;
  }
  const wanted = new Set(scope.operationIds);
  const known = new Set(operations.map((o) => o.id));
  const unknown = scope.operationIds.flatMap((id, i) => (known.has(id) ? [] : [{ path: `scope.operationIds.${i}`, message: 'Unknown or stale operation id' }]));
  if (unknown.length > 0) throw new AppError(400, 'VALIDATION_FAILED', 'Unknown or stale operation ids', unknown.slice(0, MAX_ERROR_DETAILS));
  return operations.filter((o) => wanted.has(o.id));
}

/** The repository cap named in a `TEST_CASE_LIMIT` message. */
const capOf = (e: AppError): string => /(\d+)/.exec(e.message)?.[1] ?? '?';

export function generateForCollection(req: BulkGenerateTestsRequest, deps: BulkGenerateDeps): BulkGenerateTestsResponse {
  const collection = deps.collections.get(req.collectionId);
  if (collection === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection not found');
  const environment = deps.registry.find((t) => t.id === req.environmentId);
  if (environment === undefined) throw new AppError(400, 'UNKNOWN_ENVIRONMENT', 'Unknown environment');

  const selected = resolveScope(req, collection.operations);
  const inScope = new Set(selected.map((o) => o.id));
  const overrides = new Map<string, NonNullable<BulkGenerateTestsRequest['overrides']>[number]>();
  const stray: { path: string; message: string }[] = [];
  (req.overrides ?? []).forEach((o, i) => {
    if (!inScope.has(o.operationId)) stray.push({ path: `overrides.${i}.operationId`, message: 'Override is not for an operation in scope' });
    else if (!overrides.has(o.operationId)) overrides.set(o.operationId, o);
  });
  if (stray.length > 0) throw new AppError(400, 'VALIDATION_FAILED', 'Override for an operation outside the scope', stray.slice(0, MAX_ERROR_DETAILS));

  const maxOps = Math.min(req.limits?.maxOperations ?? MAX_OPERATIONS_PER_GENERATION, MAX_OPERATIONS_PER_GENERATION);
  const maxCases = Math.min(req.limits?.maxCases ?? MAX_CASES_PER_GENERATION, MAX_CASES_PER_GENERATION);
  const design = deps.design ?? designTests;
  const start = deps.clock();
  const now = deps.now?.() ?? new Date();

  const results: OperationGenerationResult[] = [];
  let stopReason: string | undefined;
  let totalSoFar = 0;

  selected.forEach((op, index) => {
    if (stopReason === undefined && index >= maxOps) stopReason = `operation limit ${maxOps} per request`;
    if (stopReason === undefined && deps.clock() - start > GENERATION_TIME_BUDGET_MS) {
      stopReason = `time budget ${GENERATION_TIME_BUDGET_MS} ms reached`;
    }
    if (stopReason !== undefined) {
      results.push(deferred(op, stopReason));
      return;
    }

    const override = overrides.get(op.id);
    const categories = override?.categories ?? req.categories;
    let generated: GenerateTestsResponse;
    try {
      generated = design({ collection, operation: op, categories, environment, syntheticPairwise: deps.syntheticPairwise, baselineData: override?.baselineData });
    } catch {
      results.push({ ...baseResult(op), status: 'failed', error: { code: 'INTERNAL_ERROR', message: 'Generation failed for this operation' } });
      return;
    }

    const warnings = cappedWarnings(generated.warnings);
    const perCategory = emptyCounts();
    for (const c of generated.cases) perCategory[c.category]++;
    const common = {
      ...baseResult(op),
      generated: generated.cases.length,
      perCategory,
      reviewRequired: generated.cases.filter((c) => c.requiresReview).length,
      truncated: generated.truncated,
      warnings,
      ...(generated.pairwise === undefined ? {} : { pairwise: generated.pairwise }),
    };

    if (generated.cases.length === 0) {
      const why = generated.warnings.slice(0, 3).map((w) => w.message).join('; ');
      const reason = (why === '' ? 'no case could be derived from the specification' : why).slice(0, MAX_REASON_LENGTH);
      deps.testCases.recordGeneration({
        collectionId: collection.id,
        environmentId: environment.id,
        operationId: op.id,
        categories: [...categories],
        generatedAt: now.toISOString(),
        generatedCases: 0,
        modifiedCases: 0,
        ...(generated.pairwise === undefined ? {} : { pairwise: generated.pairwise }),
        stale: false,
      });
      results.push({ ...common, status: 'no-applicable-cases', reason });
      return;
    }

    if (totalSoFar + generated.cases.length > maxCases) {
      stopReason = `aggregate case limit ${maxCases} reached`;
      results.push(deferred(op, `${stopReason} (${generated.cases.length} would be added)`));
      return;
    }

    let merged: MergeOutcome;
    try {
      merged = mergeGeneratedCases({
        collection,
        operation: op,
        environment,
        categories: [...categories],
        generated,
        mergeMode: req.mergeMode,
        testCases: deps.testCases,
        now,
      });
    } catch {
      results.push({ ...baseResult(op), status: 'failed', error: { code: 'INTERNAL_ERROR', message: 'Generation failed for this operation' } });
      return;
    }

    if (merged.limit !== undefined) {
      stopReason = `test case repository is full (${capOf(merged.limit)})`;
      const { created, refreshed, unchanged, duplicates, keptModified, skippedDeleted, replaced, caseIds } = merged;
      const counts = { created, refreshed, unchanged, duplicates, keptModified, skippedDeleted, replaced, caseIds };
      const refused = merged.warnings;
      deps.testCases.recordGeneration({
        collectionId: collection.id,
        environmentId: environment.id,
        operationId: op.id,
        categories: [...categories],
        generatedAt: now.toISOString(),
        generatedCases: generated.cases.length,
        modifiedCases: merged.keptModified,
        ...(generated.pairwise === undefined ? {} : { pairwise: generated.pairwise }),
        stale: false,
      });
      results.push({ ...common, ...counts, warnings: cappedWarnings([...generated.warnings, ...refused]), status: 'deferred', reason: stopReason });
      return;
    }

    totalSoFar += generated.cases.length;
    deps.testCases.recordGeneration({
      collectionId: collection.id,
      environmentId: environment.id,
      operationId: op.id,
      categories: [...categories],
      generatedAt: now.toISOString(),
      generatedCases: generated.cases.length,
      modifiedCases: merged.keptModified,
      ...(generated.pairwise === undefined ? {} : { pairwise: generated.pairwise }),
      stale: false,
    });
    const { created, refreshed, unchanged, duplicates, keptModified, skippedDeleted, replaced, caseIds } = merged;
    const counts = { created, refreshed, unchanged, duplicates, keptModified, skippedDeleted, replaced, caseIds };
    const refused = merged.warnings;
    results.push({ ...common, ...counts, warnings: cappedWarnings([...generated.warnings, ...refused]), status: 'generated' });
  });

  const count = (status: OperationGenerationResult['status']): number => results.filter((r) => r.status === status).length;
  const sum = (pick: (r: OperationGenerationResult) => number): number => results.reduce((a, r) => a + pick(r), 0);
  const perCategory = emptyCounts();
  for (const r of results) for (const c of CATEGORIES) perCategory[c] += r.perCategory[c] ?? 0;

  let currentlyEligible: number | null = null;
  const eligible = deps.isCurrentlyEligible;
  if (eligible !== undefined) {
    const ids = new Set(results.flatMap((r) => r.caseIds));
    currentlyEligible = deps.testCases.listCollection(collection.id).filter((c) => ids.has(c.id) && eligible(c)).length;
  }

  const deferredIds = results.filter((r) => r.status === 'deferred').map((r) => r.operationId);
  const failed = count('failed');
  return {
    collectionId: collection.id,
    environmentId: environment.id,
    dataClass: collection.provenance.dataClass,
    scope: req.scope,
    incomplete: deferredIds.length > 0 || failed > 0,
    remainingOperationIds: deferredIds,
    summary: {
      selected: selected.length,
      processed: selected.length - deferredIds.length,
      withCases: count('generated'),
      withoutApplicable: count('no-applicable-cases'),
      failed,
      deferred: deferredIds.length,
      totalCases: sum((r) => r.generated),
      created: sum((r) => r.created),
      duplicates: sum((r) => r.duplicates),
      keptModified: sum((r) => r.keptModified),
      reviewRequired: sum((r) => r.reviewRequired),
      currentlyEligible,
      perCategory,
      durationMs: Math.max(0, deps.clock() - start),
    },
    operations: results,
  };
}
