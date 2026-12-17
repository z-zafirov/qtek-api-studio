import {
  MAX_TEST_CASE_NAME_LENGTH,
  type ApiCollection,
  type ApiOperation,
  type DesignWarning,
  type GenerateTestsResponse,
  type GenerationSource,
  type StoredTestCase,
  type TargetConfig,
  type TestCase,
  type TestCaseDraft,
  type TestCategory,
} from '@studio/contracts';
import { createHash } from 'node:crypto';
import { AppError } from '../../http/errors.js';
import type { TestCaseService } from '../test-cases/service.js';

export interface MergeInput {
  collection: ApiCollection;
  operation: ApiOperation;
  environment: TargetConfig;
  categories: TestCategory[];
  generated: GenerateTestsResponse;
  mergeMode: 'merge' | 'replace-generated';
  testCases: TestCaseService;
  now: Date;
}

export interface MergeOutcome {
  created: number;
  refreshed: number;
  unchanged: number;
  duplicates: number;
  keptModified: number;
  skippedDeleted: number;
  replaced: number;
  caseIds: string[];
  /** Cases the save validator refused; each is skipped and named here. */
  warnings: DesignWarning[];
  /** Set when the repository filled up; the cases written before it are still counted above. */
  limit?: AppError;
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** Identity of a definition: the operation, the request without its environment, and the assertions. */
function fingerprint(operationId: string, request: TestCase['request'], assertions: TestCase['assertions']): string {
  const rest: Record<string, unknown> = { ...request };
  delete rest['environmentId'];
  return createHash('sha256').update(canonical({ operationId, request: rest, assertions })).digest('hex');
}

const fingerprintOf = (c: TestCase | StoredTestCase): string => fingerprint(c.operationId, c.request, c.assertions);

function caseName(operation: ApiOperation, g: TestCase): string {
  const clause = (g.rationale.split(';')[0] ?? '').trim();
  return `${operation.method} ${operation.path} · ${g.category}: ${clause}`.slice(0, MAX_TEST_CASE_NAME_LENGTH);
}

export function mergeGeneratedCases(input: MergeInput): MergeOutcome {
  const { collection, operation, environment, categories, generated, mergeMode, testCases, now } = input;
  const out: MergeOutcome = { created: 0, refreshed: 0, unchanged: 0, duplicates: 0, keptModified: 0, skippedDeleted: 0, replaced: 0, caseIds: [], warnings: [] };
  const collectionId = collection.id;
  const environmentId = environment.id;

  const rows = generated.pairwise?.source === 'documented' ? generated.pairwise.rows : [];
  const pairwiseCases = generated.cases.filter((c) => c.category === 'pairwise');
  const rowOf = (g: TestCase): string[] | undefined =>
    rows.length === pairwiseCases.length && g.category === 'pairwise' ? rows[pairwiseCases.indexOf(g)] : undefined;
  const sourceOf = (g: TestCase): GenerationSource => {
    const row = rowOf(g);
    return {
      kind: 'designer',
      generatedCaseId: g.id,
      environmentId,
      categories: [...categories],
      generatedAt: now.toISOString(),
      ...(row === undefined ? {} : { pairwiseRow: [...row] }),
    };
  };

  /** Fingerprints of unmodified generated cases in this environment, by the generator id they were adopted for. */
  const existing = new Map<string, Set<string>>();
  for (const c of testCases.listCollection(collectionId)) {
    if (c.origin !== 'generated' || c.modified || c.generation === null || c.generation.environmentId !== environmentId) continue;
    const key = fingerprintOf(c);
    const owners = existing.get(key) ?? new Set<string>();
    owners.add(c.generation.generatedCaseId);
    existing.set(key, owners);
  }

  const adoptCase = (g: TestCase): void => {
    const print = fingerprintOf(g);
    const found = testCases.findGenerated(collectionId, environmentId, g.id);
    if (found === undefined) {
      const request: TestCaseDraft['request'] = {
        environmentId: g.request.environmentId,
        pathParams: g.request.pathParams,
        queryParams: g.request.queryParams,
        headers: g.request.headers,
        ...(g.request.body === undefined ? {} : { body: g.request.body }),
        ...(g.request.credentialRef === undefined ? {} : { credentialRef: g.request.credentialRef }),
      };
      const draft: TestCaseDraft = {
        collectionId,
        operationId: operation.id,
        category: g.category,
        name: caseName(operation, g),
        request,
        authIntent: operation.requiresAuth ? 'configured' : 'none',
        preconditions: [],
        assertions: g.assertions,
      };
      const created = testCases.create(draft, {
        origin: 'generated',
        generation: sourceOf(g),
        baseline: g,
        ...(g.requiresReview ? {} : { reviewStatus: 'not-required' as const }),
      });
      out.created++;
      out.caseIds.push(created.id);
      return;
    }

    out.caseIds.push(found.id);
    if (found.modified) {
      if (mergeMode === 'replace-generated') {
        testCases.replaceGenerated(found.id, g, sourceOf(g));
        out.replaced++;
      } else {
        out.keptModified++;
      }
    } else if (fingerprintOf(found) === print) {
      out.unchanged++;
    } else {
      testCases.refreshGenerated(found.id, g, sourceOf(g));
      out.refreshed++;
    }
  };

  const batch = new Set<string>();
  for (const g of generated.cases) {
    const print = fingerprintOf(g);
    const owners = existing.get(print);
    const ownedByOther = owners !== undefined && [...owners].some((id) => id !== g.id);
    if (batch.has(print) || ownedByOther) {
      out.duplicates++;
      continue;
    }
    batch.add(print);

    if (testCases.isTombstoned(collectionId, environmentId, g.id)) {
      if (mergeMode !== 'replace-generated') {
        out.skippedDeleted++;
        continue;
      }
      testCases.clearTombstone(collectionId, environmentId, g.id);
    }

    try {
      adoptCase(g);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (e.code === 'TEST_CASE_LIMIT') {
        out.limit = e;
        return out;
      }
      if (e.code !== 'VALIDATION_FAILED') throw e;
      const first = Array.isArray(e.details) ? (e.details[0] as { path?: string; message?: string } | undefined) : undefined;
      out.warnings.push({
        code: 'case-rejected',
        message: `A generated case was not stored: ${first?.message ?? e.message}`,
        ...(first?.path === undefined ? {} : { path: first.path }),
        caseId: g.id,
      });
    }
  }
  return out;
}
