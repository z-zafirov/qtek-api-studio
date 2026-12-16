import type { GenerateTestsRequest, GenerateTestsResponse, TestCase } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { SelectionInputSchema, resolveSelection } from './selection.js';
import type { StudioClient } from './studio-client.js';

const testCase = (id: string, requiresReview = false): TestCase => ({
  id,
  operationId: 'op',
  category: 'positive',
  request: { operationId: 'op', environmentId: 'e', pathParams: {}, queryParams: {}, headers: {} },
  assertions: [],
  requiresReview,
  rationale: `why ${id}`,
});
const byOperation: Record<string, TestCase[]> = { a: [testCase('a1'), testCase('a2', true), testCase('a3')], b: [testCase('b1')] };

function client(calls: GenerateTestsRequest[] = []): StudioClient {
  return {
    async generateTests(req: GenerateTestsRequest) {
      calls.push(req);
      return { ok: true as const, data: { cases: byOperation[req.operationId] ?? [] } as unknown as GenerateTestsResponse };
    },
  } as unknown as StudioClient;
}
const selection = (operationId: string, caseIds: string[]) => ({ operationId, categories: ['positive' as const], caseIds });
const input = (...selections: ReturnType<typeof selection>[]) => ({ collectionId: 'c', environmentId: 'e', selections });

describe('resolveSelection', () => {
  it('picks the requested ids with one generate call per selection, splitting off cases that need review', async () => {
    const calls: GenerateTestsRequest[] = [];
    const out = await resolveSelection(client(calls), input(selection('a', ['a1', 'a2']), selection('b', ['b1'])));
    expect(out).toMatchObject({ ok: true, data: { needsReview: [{ caseId: 'a2', rationale: 'why a2' }], unknown: [] } });
    expect(out.ok && out.data.runnable.map((c) => c.id)).toEqual(['a1', 'b1']);
    expect(calls).toEqual([
      { collectionId: 'c', environmentId: 'e', operationId: 'a', categories: ['positive'] },
      { collectionId: 'c', environmentId: 'e', operationId: 'b', categories: ['positive'] },
    ]);
  });
  it('reports unknown ids, including an id of another operation', async () => {
    const out = await resolveSelection(client(), input(selection('a', ['nope', 'b1'])));
    expect(out).toMatchObject({ ok: true, data: { runnable: [], unknown: [{ operationId: 'a', caseId: 'nope' }, { operationId: 'a', caseId: 'b1' }] } });
  });
  it('passes a Studio error through', async () => {
    const failing = { generateTests: async () => ({ ok: false, error: { code: 'NOT_FOUND', message: 'no' } }) } as unknown as StudioClient;
    expect(await resolveSelection(failing, input(selection('a', ['a1'])))).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: 'no' } });
  });
});

describe('SelectionInputSchema', () => {
  const ids = (n: number, prefix = 'x') => Array.from({ length: n }, (_v, i) => `${prefix}${i}`);
  it('accepts 20 ids across selections', () => {
    expect(SelectionInputSchema.safeParse(input(selection('a', ids(10)), selection('b', ids(10, 'y')))).success).toBe(true);
  });
  it.each([
    ['a duplicate id', input(selection('a', ['a1']), selection('b', ['a1']))],
    ['more than 20 ids', input(selection('a', ids(11)), selection('b', ids(10, 'y')))],
    ['an extra key', { ...input(selection('a', ['a1'])), reviewed: true }],
  ])('refuses %s', (_name, value) => {
    expect(SelectionInputSchema.safeParse(value).success).toBe(false);
  });
});
