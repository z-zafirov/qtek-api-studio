import {
  MAX_STORED_TEST_CASES,
  MAX_TEST_CASE_NAME_LENGTH,
  type ApiCollection,
  type ApiRequest,
  type GenerationRecord,
  type GenerationSource,
  type StoredTestCase,
  type TargetConfig,
  type TestCase,
  type TestCaseDraft,
  type TestCaseListQuery,
  type TestCaseListResponse,
  type TestCaseRef,
  type TestCaseRevisionRequest,
  type TestCaseUpdateRequest,
  type TestCaseValidation,
} from '@studio/contracts';
import { randomBytes } from 'node:crypto';
import { AppError } from '../../http/errors.js';
import type { CollectionStore } from '../collections/store.js';
import type { CredentialStore } from '../security/credentials.js';
import { verifyPairCoverage } from '../test-design/pair-coverage.js';
import type { StoredRecord, TestCaseRepository } from './repository.js';
import { exceedsJsonDepth, MAX_JSON_DEPTH, validateTestCaseDefinition } from './validate.js';

export interface TestCaseServiceDeps {
  repository: TestCaseRepository;
  collections: CollectionStore;
  registry: readonly TargetConfig[];
  credentialStore: CredentialStore;
  /** Seam for the auth plan; defaults to `credentialStore.has`. */
  isKnownCredentialRef?: (ref: string) => boolean;
  now: () => Date;
  newId?: () => string;
}

export interface InternalCreate {
  origin: 'generated';
  generation: GenerationSource;
  baseline?: TestCase;
  reviewStatus?: 'not-required';
}

/**
 * `internal` of `create` and every method below `generationRecords` serve bulk generation only; no route reaches them.
 * They are bounded, return clones and never touch other cases:
 * - `listCollection`: every stored case of a collection, in insertion order (404 when the collection is gone).
 * - `findGenerated`: the case adopted for a generator case id, if any.
 * - `isTombstoned` / `clearTombstone`: a deleted generated case is not re-adopted until its tombstone is cleared.
 * - `refreshGenerated`: new generator output for an adopted case. An unmodified case takes the new content; a modified
 *   case keeps the user's edits and only gets the new baseline.
 * - `replaceGenerated`: overwrites the case with the new generator output, edits and approval included.
 * - `recordGeneration`: stores or overwrites the record of one (collection, environment, operation) generation.
 */
export interface TestCaseService {
  list(query: TestCaseListQuery): TestCaseListResponse;
  get(id: string): StoredTestCase;
  getRevision(ref: TestCaseRef): StoredTestCase | undefined;
  validate(draft: TestCaseDraft): TestCaseValidation;
  create(draft: TestCaseDraft, internal?: InternalCreate): StoredTestCase;
  update(id: string, req: TestCaseUpdateRequest): StoredTestCase;
  duplicate(id: string, req: TestCaseRevisionRequest): StoredTestCase;
  remove(id: string, expectedRevision: number): { id: string; revision: number; deleted: true };
  approve(id: string, req: TestCaseRevisionRequest): StoredTestCase;
  resetToGenerated(id: string, req: TestCaseRevisionRequest): StoredTestCase;
  generationRecords(collectionId: string): GenerationRecord[];
  listCollection(collectionId: string): StoredTestCase[];
  findGenerated(collectionId: string, environmentId: string, generatedCaseId: string): StoredTestCase | undefined;
  isTombstoned(collectionId: string, environmentId: string, generatedCaseId: string): boolean;
  clearTombstone(collectionId: string, environmentId: string, generatedCaseId: string): void;
  refreshGenerated(id: string, baseline: TestCase, generation: GenerationSource): StoredTestCase;
  replaceGenerated(id: string, baseline: TestCase, generation: GenerationSource): StoredTestCase;
  recordGeneration(record: GenerationRecord): void;
}

type CaseData = Omit<StoredTestCase, 'validation'>;

const MAX_ERROR_DETAILS = 20;

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

const sameJson = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

const recordKey = (collectionId: string, environmentId: string, operationId: string): string =>
  JSON.stringify([collectionId, environmentId, operationId]);

export function createTestCaseService(deps: TestCaseServiceDeps): TestCaseService {
  const { repository, collections, registry, credentialStore, now } = deps;
  const isKnownRef = deps.isKnownCredentialRef ?? ((ref: string) => credentialStore.has(ref));
  const newId = deps.newId ?? ((): string => `tcr_${randomBytes(8).toString('hex')}`);
  /** Map insertion order gives FIFO eviction. */
  const generations = new Map<string, GenerationRecord>();

  const iso = (): string => now().toISOString();

  const validateDefinition = (
    collection: ApiCollection | undefined,
    operationId: string,
    def: Pick<TestCaseDraft, 'request' | 'authIntent' | 'preconditions' | 'assertions'>,
  ): TestCaseValidation =>
    validateTestCaseDefinition({ collection, operationId, draft: def, registry, isKnownCredentialRef: isKnownRef });

  const dropCollection = (collectionId: string): void => {
    repository.dropCollection(collectionId);
    for (const [key, rec] of [...generations]) if (rec.collectionId === collectionId) generations.delete(key);
  };

  /** The collection of a stored case; a missing one drops everything stored for it. */
  const requireCollection = (collectionId: string): ApiCollection => {
    const collection = collections.get(collectionId);
    if (collection === undefined) {
      dropCollection(collectionId);
      throw new AppError(404, 'NOT_FOUND', 'Collection not found');
    }
    return collection;
  };

  const withValidation = (data: CaseData, collection: ApiCollection | undefined): StoredTestCase => ({
    ...data,
    validation: validateDefinition(collection, data.operationId, data),
  });

  const loadRecord = (id: string): StoredRecord => {
    const record = repository.get(id);
    if (record === undefined) throw new AppError(404, 'NOT_FOUND', 'Test case not found');
    if (collections.get(record.case.collectionId) === undefined) {
      dropCollection(record.case.collectionId);
      throw new AppError(404, 'NOT_FOUND', 'Test case not found');
    }
    return record;
  };

  const checkRevision = (data: CaseData, expected: number): void => {
    if (data.revision !== expected) {
      throw new AppError(409, 'REVISION_CONFLICT', `Test case changed since revision ${expected}; reload it`);
    }
  };

  const view = (record: StoredRecord): StoredTestCase =>
    withValidation(record.case, collections.get(record.case.collectionId));

  const operationKey = (data: CaseData, baseline: TestCase | undefined): string =>
    recordKey(data.collectionId, data.generation?.environmentId ?? data.request.environmentId, baseline?.operationId ?? data.operationId);

  const markStale = (record: StoredRecord): void => {
    if (record.case.origin !== 'generated') return;
    const found = generations.get(operationKey(record.case, record.baseline));
    if (found !== undefined) found.stale = true;
  };

  const rejectInvalid = (validation: TestCaseValidation): void => {
    const blocking = validation.issues.filter((i) => i.severity === 'error' || i.severity === 'unsafe');
    if (blocking.length === 0) return;
    throw new AppError(
      400,
      'VALIDATION_FAILED',
      'Test case definition is invalid',
      blocking.slice(0, MAX_ERROR_DETAILS).map((i) => ({ path: i.path, message: i.message })),
    );
  };

  const cleanName = (name: string): string => {
    const trimmed = name.trim();
    if (trimmed === '') {
      throw new AppError(400, 'VALIDATION_FAILED', 'Test case definition is invalid', [
        { path: 'name', message: 'Name must not be blank' },
      ]);
    }
    return trimmed;
  };

  const bump = (data: CaseData): CaseData => ({ ...data, revision: data.revision + 1, updatedAt: iso() });

  const derivedAuthIntent = (collection: ApiCollection, operationId: string): 'configured' | 'none' =>
    collection.operations.find((o) => o.id === operationId)?.requiresAuth === true ? 'configured' : 'none';

  const contentOf = (data: CaseData): unknown => [
    data.category, data.request, data.assertions, data.reviewStatus, data.authIntent, data.preconditions, data.rationale,
    data.generation, data.modified, data.approvedAt, data.approvedRevision,
  ];

  /** Refuses a value too deeply nested for the recursive clone and schema helpers; runs before any of them. */
  const rejectTooDeep = (values: Array<[string, unknown]>): void => {
    const deep = values.filter(([, v]) => exceedsJsonDepth(v));
    if (deep.length === 0) return;
    throw new AppError(
      400,
      'VALIDATION_FAILED',
      'Test case definition is invalid',
      deep.map(([path]) => ({ path, message: `Value is nested deeper than ${MAX_JSON_DEPTH} levels` })),
    );
  };

  const applyBaseline = (data: CaseData, baseline: TestCase, collection: ApiCollection): CaseData => ({
    ...data,
    operationId: baseline.operationId,
    category: baseline.category,
    request: structuredClone(baseline.request),
    assertions: structuredClone(baseline.assertions),
    rationale: baseline.rationale,
    requiresReview: baseline.requiresReview,
    authIntent: derivedAuthIntent(collection, baseline.operationId),
    preconditions: [],
    reviewStatus: baseline.requiresReview ? 'review-required' : 'not-required',
    modified: false,
    approvedAt: null,
    approvedRevision: null,
  });

  const persistIfChanged = (before: StoredRecord, next: CaseData, baseline: TestCase): StoredTestCase => {
    const changed = !sameJson(contentOf(before.case), contentOf(next));
    const stored = changed ? bump(next) : next;
    repository.put({ case: stored, baseline });
    if (changed) markStale({ case: stored, baseline });
    return view({ case: stored, baseline });
  };

  const adopt = (id: string, baseline: TestCase, generation: GenerationSource, overwrite: boolean): StoredTestCase => {
    const record = loadRecord(id);
    if (record.case.origin !== 'generated') throw new AppError(400, 'VALIDATION_FAILED', 'Only generated cases can be refreshed');
    const collection = requireCollection(record.case.collectionId);
    const withGeneration: CaseData = { ...record.case, generation: structuredClone(generation), hasGeneratedBaseline: true };
    const takesBaseline = overwrite || !record.case.modified;
    const next = takesBaseline ? applyBaseline(withGeneration, baseline, collection) : withGeneration;
    if (takesBaseline) rejectInvalid(validateDefinition(collection, next.operationId, next));
    return persistIfChanged(record, next, structuredClone(baseline));
  };

  const generationView = (collectionId: string, record: GenerationRecord, cases: StoredRecord[]): GenerationRecord => {
    const members = cases.filter(
      (r) =>
        r.case.origin === 'generated' &&
        r.case.generation?.environmentId === record.environmentId &&
        (r.baseline?.operationId ?? r.case.operationId) === record.operationId,
    );
    const unmodified = members.filter((r) => !r.case.modified);
    const out: GenerationRecord = {
      ...structuredClone(record),
      collectionId,
      generatedCases: unmodified.length,
      modifiedCases: members.length - unmodified.length,
    };
    if (record.pairwise?.source === 'documented') {
      const rows = unmodified.flatMap((r) => (r.case.generation?.pairwiseRow === undefined ? [] : [[...r.case.generation.pairwiseRow]]));
      out.pairwise = { ...structuredClone(record.pairwise), rows, ...verifyPairCoverage(record.pairwise.factors, rows) };
    }
    return out;
  };

  const generationRecords = (collectionId: string): GenerationRecord[] => {
    const cases = repository.listByCollection(collectionId);
    return [...generations.values()]
      .filter((r) => r.collectionId === collectionId)
      .map((r) => generationView(collectionId, r, cases));
  };

  const create = (draft: TestCaseDraft, internal?: InternalCreate): StoredTestCase => {
    const collection = requireCollection(draft.collectionId);
    rejectTooDeep([['request.body', draft.request.body], ['assertions', draft.assertions]]);
    const request: ApiRequest = { ...structuredClone(draft.request), operationId: draft.operationId };
    const validation = validateDefinition(collection, draft.operationId, { ...draft, request });
    rejectInvalid(validation);
    const timestamp = iso();
    const reviewStatus = internal?.reviewStatus ?? 'review-required';
    const data: CaseData = {
      id: newId(),
      collectionId: draft.collectionId,
      operationId: draft.operationId,
      category: draft.category,
      name: cleanName(draft.name),
      description: draft.description ?? '',
      notes: draft.notes ?? '',
      request,
      authIntent: draft.authIntent,
      preconditions: structuredClone(draft.preconditions),
      assertions: structuredClone(draft.assertions),
      requiresReview: reviewStatus !== 'not-required',
      rationale: internal?.baseline?.rationale ?? '',
      origin: internal === undefined ? 'manual' : 'generated',
      generation: internal === undefined ? null : structuredClone(internal.generation),
      duplicatedFrom: null,
      reviewStatus,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      approvedAt: null,
      approvedRevision: null,
      modified: false,
      hasGeneratedBaseline: internal?.baseline !== undefined,
    };
    const record: StoredRecord = internal?.baseline === undefined ? { case: data } : { case: data, baseline: structuredClone(internal.baseline) };
    repository.put(record);
    return withValidation(data, collection);
  };

  const update = (id: string, req: TestCaseUpdateRequest): StoredTestCase => {
    const record = loadRecord(id);
    const collection = requireCollection(record.case.collectionId);
    const cur = record.case;
    checkRevision(cur, req.expectedRevision);
    const c = req.changes;
    rejectTooDeep([['changes.request.body', c.request?.body], ['changes.assertions', c.assertions]]);
    const operationId = c.operationId ?? cur.operationId;
    const request: ApiRequest = { ...structuredClone(c.request ?? cur.request), operationId };
    const merged: CaseData = {
      ...cur,
      operationId,
      category: c.category ?? cur.category,
      name: c.name === undefined ? cur.name : cleanName(c.name),
      description: c.description ?? cur.description,
      notes: c.notes ?? cur.notes,
      request,
      authIntent: c.authIntent ?? cur.authIntent,
      preconditions: structuredClone(c.preconditions ?? cur.preconditions),
      assertions: structuredClone(c.assertions ?? cur.assertions),
    };
    if (sameJson(merged, cur)) return view(record);
    rejectInvalid(validateDefinition(collection, operationId, merged));
    const material = !sameJson(
      [cur.operationId, cur.request, cur.authIntent, cur.preconditions, cur.assertions],
      [merged.operationId, merged.request, merged.authIntent, merged.preconditions, merged.assertions],
    );
    const next = bump(
      material
        ? {
            ...merged,
            reviewStatus: 'review-required',
            requiresReview: true,
            approvedAt: null,
            approvedRevision: null,
            modified: cur.origin === 'generated' ? true : cur.modified,
          }
        : merged,
    );
    repository.put({ ...record, case: next });
    if (material) markStale(record);
    return view({ ...record, case: next });
  };

  const duplicate = (id: string, req: TestCaseRevisionRequest): StoredTestCase => {
    const record = loadRecord(id);
    const collection = requireCollection(record.case.collectionId);
    const cur = record.case;
    checkRevision(cur, req.expectedRevision);
    const timestamp = iso();
    const copy: CaseData = {
      ...structuredClone(cur),
      id: newId(),
      name: `${cur.name} (copy)`.slice(0, MAX_TEST_CASE_NAME_LENGTH),
      origin: 'manual',
      generation: null,
      duplicatedFrom: { id: cur.id, revision: cur.revision },
      reviewStatus: 'review-required',
      requiresReview: true,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      approvedAt: null,
      approvedRevision: null,
      modified: false,
      hasGeneratedBaseline: false,
    };
    repository.put({ case: copy });
    return withValidation(copy, collection);
  };

  const remove = (id: string, expectedRevision: number): { id: string; revision: number; deleted: true } => {
    const record = loadRecord(id);
    checkRevision(record.case, expectedRevision);
    repository.remove(id);
    markStale(record);
    return { id, revision: record.case.revision, deleted: true };
  };

  const approve = (id: string, req: TestCaseRevisionRequest): StoredTestCase => {
    const record = loadRecord(id);
    checkRevision(record.case, req.expectedRevision);
    const current = view(record);
    if (!current.validation.valid) {
      throw new AppError(400, 'VALIDATION_FAILED', 'Fix the definition errors before approving');
    }
    if (current.assertions.length === 0) {
      throw new AppError(400, 'VALIDATION_FAILED', 'A case with no assertions cannot be approved');
    }
    const next = bump({ ...record.case, reviewStatus: 'approved', requiresReview: true });
    next.approvedAt = next.updatedAt;
    next.approvedRevision = next.revision;
    repository.put({ ...record, case: next });
    return view({ ...record, case: next });
  };

  const resetToGenerated = (id: string, req: TestCaseRevisionRequest): StoredTestCase => {
    const record = loadRecord(id);
    const collection = requireCollection(record.case.collectionId);
    const baseline = record.baseline;
    if (!record.case.hasGeneratedBaseline || baseline === undefined) {
      throw new AppError(400, 'VALIDATION_FAILED', 'Only generated cases can be reset');
    }
    checkRevision(record.case, req.expectedRevision);
    const next = bump(applyBaseline(record.case, baseline, collection));
    rejectInvalid(validateDefinition(collection, next.operationId, next));
    repository.put({ ...record, case: next });
    markStale(record);
    return view({ ...record, case: next });
  };

  const matches = (data: CaseData, query: TestCaseListQuery): boolean =>
    (query.operationId === undefined || data.operationId === query.operationId) &&
    (query.environmentId === undefined || data.request.environmentId === query.environmentId);

  return {
    list(query) {
      requireCollection(query.collectionId);
      const testCases = repository
        .listByCollection(query.collectionId)
        .filter((r) => matches(r.case, query))
        .map(view);
      const generation = generationRecords(query.collectionId).filter(
        (g) =>
          (query.operationId === undefined || g.operationId === query.operationId) &&
          (query.environmentId === undefined || g.environmentId === query.environmentId),
      );
      return { collectionId: query.collectionId, storage: 'in-memory', total: testCases.length, testCases, generation };
    },
    get: (id) => view(loadRecord(id)),
    getRevision(ref) {
      const record = repository.get(ref.id);
      if (record === undefined) return undefined;
      if (collections.get(record.case.collectionId) === undefined) {
        dropCollection(record.case.collectionId);
        return undefined;
      }
      return record.case.revision === ref.revision ? view(record) : undefined;
    },
    validate: (draft) => {
      requireCollection(draft.collectionId);
      const request: ApiRequest = { ...draft.request, operationId: draft.operationId };
      return validateDefinition(collections.get(draft.collectionId), draft.operationId, { ...draft, request });
    },
    create,
    update,
    duplicate,
    remove,
    approve,
    resetToGenerated,
    generationRecords,
    listCollection(collectionId) {
      requireCollection(collectionId);
      return repository.listByCollection(collectionId).map(view);
    },
    findGenerated(collectionId, environmentId, generatedCaseId) {
      const record = repository.findGenerated(collectionId, environmentId, generatedCaseId);
      return record === undefined ? undefined : view(record);
    },
    isTombstoned: (c, e, g) => repository.isTombstoned(c, e, g),
    clearTombstone: (c, e, g) => {
      repository.clearTombstone(c, e, g);
    },
    refreshGenerated: (id, baseline, generation) => adopt(id, baseline, generation, false),
    replaceGenerated: (id, baseline, generation) => adopt(id, baseline, generation, true),
    recordGeneration(record) {
      const key = recordKey(record.collectionId, record.environmentId, record.operationId);
      generations.delete(key);
      generations.set(key, structuredClone(record));
      while (generations.size > MAX_STORED_TEST_CASES) {
        const oldest = generations.keys().next();
        if (oldest.done === true) break;
        generations.delete(oldest.value);
      }
    },
  };
}
