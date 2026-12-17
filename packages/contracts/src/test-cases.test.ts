import { describe, expect, it } from 'vitest';
import {
  StoredTestCaseSchema,
  TestCaseDraftSchema,
  TestCaseRecordIdSchema,
  TestCaseUpdateRequestSchema,
} from './test-cases.js';

const draft = {
  collectionId: 'col_1',
  operationId: 'getPet',
  category: 'positive',
  name: 'Gets a pet',
  request: { environmentId: 'env', pathParams: { id: '1' }, queryParams: {}, headers: {} },
  authIntent: 'configured',
  assertions: [{ type: 'status', expected: 200 }],
};

describe('test case contracts', () => {
  it('accepts a draft and defaults preconditions', () => {
    const parsed = TestCaseDraftSchema.parse(draft);
    expect(parsed.preconditions).toEqual([]);
  });

  it.each(['reviewStatus', 'origin', 'revision', 'requiresReview'])('draft refuses server-owned field %s', (key) => {
    expect(TestCaseDraftSchema.safeParse({ ...draft, [key]: 'x' }).success).toBe(false);
  });

  it('update needs changes and cannot move collection', () => {
    expect(TestCaseUpdateRequestSchema.safeParse({ expectedRevision: 1, changes: {} }).success).toBe(false);
    expect(
      TestCaseUpdateRequestSchema.safeParse({ expectedRevision: 1, changes: { collectionId: 'other' } }).success,
    ).toBe(false);
    expect(TestCaseUpdateRequestSchema.safeParse({ expectedRevision: 1, changes: { name: 'n' } }).success).toBe(true);
    expect(TestCaseUpdateRequestSchema.safeParse({ expectedRevision: 0, changes: { name: 'n' } }).success).toBe(false);
  });

  it('checks record id format', () => {
    expect(TestCaseRecordIdSchema.safeParse('tcr_0123456789abcdef').success).toBe(true);
    expect(TestCaseRecordIdSchema.safeParse('tc_0123456789abcdef').success).toBe(false);
    expect(TestCaseRecordIdSchema.safeParse('tcr_0123456789ABCDEF').success).toBe(false);
  });

  it('stored case round-trips and keeps the requiresReview invariant example', () => {
    const stored = {
      id: 'tcr_0123456789abcdef',
      collectionId: 'col_1',
      operationId: 'getPet',
      category: 'positive',
      name: 'Gets a pet',
      description: '',
      notes: '',
      request: { operationId: 'getPet', environmentId: 'env', pathParams: { id: '1' }, queryParams: {}, headers: {} },
      assertions: [{ type: 'status', expected: 200 }],
      requiresReview: true,
      rationale: 'r',
      origin: 'generated',
      generation: {
        kind: 'designer',
        generatedCaseId: 'tc_abc',
        environmentId: 'env',
        categories: ['positive'],
        generatedAt: '2026-01-01T00:00:00.000Z',
      },
      duplicatedFrom: null,
      authIntent: 'configured',
      preconditions: [],
      reviewStatus: 'review-required',
      revision: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      approvedAt: null,
      approvedRevision: null,
      modified: false,
      hasGeneratedBaseline: true,
      validation: { valid: true, draft: false, issues: [] },
    };
    const parsed = StoredTestCaseSchema.safeParse(stored);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.requiresReview).toBe(parsed.data.reviewStatus !== 'not-required');
      expect(JSON.parse(JSON.stringify(parsed.data))).toEqual(parsed.data);
    }
  });
});
