import {
  INTENTIONAL_FAILURE_STATUS,
  TestCaseSchema,
  type ApiCollection,
  type ApiOperation,
  type RunTestsRequest,
  type TargetConfig,
  type TestCase,
  type TestCategory,
} from '@studio/contracts';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../../http/errors.js';
import { designTests } from '../test-design/index.js';
import type { SyntheticPairwiseFixture } from '../test-design/synthetic-fixture.js';

/** One case ready to run, in submission order (the CH-07 demo last). */
export interface PreparedCase {
  testCase: TestCase;
  reviewed: boolean;
  intentionalFailure: boolean;
  operation: ApiOperation;
}

export interface PreparedRun {
  collection: ApiCollection;
  environment: TargetConfig;
  items: PreparedCase[];
}

/** Server-issued AI proposals (D-31): the only cases besides `designTests` output that may run. */
export type ProposalLookup = (id: string) => { collectionId: string; testCase: TestCase } | undefined;

export interface PrepareInput {
  request: RunTestsRequest;
  collection: ApiCollection | undefined;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
  proposals?: ProposalLookup;
}

const MAX_DETAILS = 20;
const MISMATCH = 'Case does not match the generated case for this collection and environment';
const DEMO_RATIONALE = 'CH-07 demo: intentional failure, not a Charge defect';
const NO_DEMO_SOURCE = 'The intentional-failure demo needs a selected positive GET/HEAD case that needs no review and has a status assertion';

const refuse = (details: { path: string; message: string }[], message = 'Invalid test run request'): AppError =>
  new AppError(400, 'VALIDATION_FAILED', message, details.slice(0, MAX_DETAILS));

/** Normalised form used to compare a submitted case with its generated twin. */
const canonical = (c: TestCase): unknown => JSON.parse(JSON.stringify(TestCaseSchema.parse(c)));

function demoCopy(source: TestCase): TestCase {
  const digest = createHash('sha256').update(`${source.id}\u0000intentional-failure`).digest('hex');
  return {
    ...structuredClone(source),
    id: `tc_${digest.slice(0, 16)}`,
    rationale: `${DEMO_RATIONALE} (copy of ${source.id}, expects status ${INTENTIONAL_FAILURE_STATUS})`,
    assertions: source.assertions.map((a) => (a.type === 'status' ? { ...a, expected: INTENTIONAL_FAILURE_STATUS } : structuredClone(a))),
  };
}

const isDemoSource = (item: PreparedCase): boolean =>
  item.testCase.category === 'positive' &&
  !item.testCase.requiresReview &&
  (item.operation.method === 'GET' || item.operation.method === 'HEAD') &&
  item.testCase.assertions.filter((a) => a.type === 'status').length === 1;

/**
 * Pure preflight. The first refusal throws, so nothing is executed or stored.
 * The cases must be exactly what `designTests` generates (D-26): the client cannot edit what runs.
 */
export function prepareRun(input: PrepareInput): PreparedRun {
  const { request, collection } = input;
  if (collection === undefined) throw new AppError(404, 'NOT_FOUND', 'Collection not found');
  const environment = input.registry.find((t) => t.id === request.environmentId);
  if (environment === undefined) throw new AppError(400, 'UNKNOWN_ENVIRONMENT', 'Unknown environment');
  if (environment.status !== 'enabled' || environment.origin === undefined) throw new AppError(403, 'DESTINATION_DENIED', 'Environment is disabled');

  const operations = new Map(collection.operations.map((o) => [o.id, o]));
  const consistency: { path: string; message: string }[] = [];
  request.cases.forEach((c, i) => {
    if (!operations.has(c.operationId)) consistency.push({ path: `cases.${i}.operationId`, message: 'Unknown operation' });
    else if (c.request.operationId !== c.operationId || c.request.environmentId !== request.environmentId) {
      consistency.push({ path: `cases.${i}.request`, message: 'Request does not belong to this operation and environment' });
    }
  });
  if (consistency.length > 0) throw refuse(consistency);

  const categoriesByOperation = new Map<string, Set<TestCategory>>();
  for (const c of request.cases) categoriesByOperation.set(c.operationId, (categoriesByOperation.get(c.operationId) ?? new Set()).add(c.category));
  const generated = new Map<string, unknown>();
  for (const [operationId, categories] of categoriesByOperation) {
    const operation = operations.get(operationId) as ApiOperation;
    const out = designTests({ collection, operation, categories: [...categories], environment, syntheticPairwise: input.syntheticPairwise });
    for (const c of out.cases) generated.set(c.id, canonical(c));
  }
  const mismatches: { path: string; message: string }[] = [];
  request.cases.forEach((c, i) => {
    const issued = input.proposals?.(c.id);
    // A proposal is a twin only inside the collection it was issued for.
    const twin = generated.get(c.id) ?? (issued?.collectionId === request.collectionId ? canonical(issued.testCase) : undefined);
    // `canonical` parses with TestCaseSchema, which drops `reviewed`.
    if (twin === undefined || !isDeepStrictEqual(canonical(c), twin)) mismatches.push({ path: `cases.${i}`, message: MISMATCH });
  });
  if (mismatches.length > 0) throw refuse(mismatches, MISMATCH);

  const items: PreparedCase[] = request.cases.map((c) => {
    return { testCase: TestCaseSchema.parse(c), reviewed: c.reviewed, intentionalFailure: false, operation: operations.get(c.operationId) as ApiOperation };
  });
  if (request.includeIntentionalFailure) {
    const source = items.find(isDemoSource);
    if (source === undefined) throw refuse([{ path: 'includeIntentionalFailure', message: NO_DEMO_SOURCE }], NO_DEMO_SOURCE);
    items.push({ testCase: demoCopy(source.testCase), reviewed: source.reviewed, intentionalFailure: true, operation: source.operation });
  }
  return { collection, environment, items };
}
