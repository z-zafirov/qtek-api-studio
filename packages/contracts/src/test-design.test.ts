import { describe, expect, it } from 'vitest';
import {
  BulkGenerateTestsRequestSchema,
  GenerateTestsAnyRequestSchema,
  MAX_CASES_PER_GENERATION,
  MAX_OPERATIONS_PER_GENERATION,
} from './test-design.js';

const legacy = { collectionId: 'c', operationId: 'op', categories: ['positive'], environmentId: 'e' };
const bulk = { collectionId: 'c', environmentId: 'e', scope: { kind: 'collection' }, categories: ['positive'] };

describe('bulk generation contracts', () => {
  it('distinguishes legacy and bulk generate bodies', () => {
    const l = GenerateTestsAnyRequestSchema.parse(legacy);
    expect('operationId' in l).toBe(true);
    const b = GenerateTestsAnyRequestSchema.parse(bulk);
    expect('scope' in b).toBe(true);
    if ('mergeMode' in b) expect(b.mergeMode).toBe('merge');
  });

  it('refuses limits above server limits', () => {
    expect(
      BulkGenerateTestsRequestSchema.safeParse({ ...bulk, limits: { maxOperations: MAX_OPERATIONS_PER_GENERATION + 1 } })
        .success,
    ).toBe(false);
    expect(
      BulkGenerateTestsRequestSchema.safeParse({ ...bulk, limits: { maxCases: MAX_CASES_PER_GENERATION + 1 } }).success,
    ).toBe(false);
    expect(BulkGenerateTestsRequestSchema.safeParse({ ...bulk, limits: { maxCases: 10 } }).success).toBe(true);
  });

  it('refuses scope and operationId together', () => {
    expect(GenerateTestsAnyRequestSchema.safeParse({ ...bulk, operationId: 'op' }).success).toBe(false);
    expect(GenerateTestsAnyRequestSchema.safeParse({ ...legacy, scope: { kind: 'collection' } }).success).toBe(false);
  });
});
