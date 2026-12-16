import type { ApiOperation } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import { getStation, param, storedCase } from '../components/fixtures.js';
import { emptyFormFor, fieldErrorsFrom, formFromStored, isDirty, isMaterialChange, toChanges, toDraft, type CaseFormValues } from './case-form.js';

const withExamples: ApiOperation = {
  ...getStation,
  requiresAuth: true,
  parameters: [param('stationId', 'path', { required: true, example: 'st-1' }), param('limit', 'query'), param('page', 'query', { schema: { type: 'integer', default: 1 } })],
  responses: { '200': { statusCode: '200', content: { 'application/json': { schema: { type: 'object' } } } } },
};

const base = (over: Partial<CaseFormValues> = {}): CaseFormValues => ({ ...emptyFormFor(getStation, 'charge-fallback', ''), name: 'n', ...over });

describe('case form model', () => {
  it('prefill uses only spec examples/defaults; no example gives empty value', () => {
    const v = emptyFormFor(withExamples, 'charge-fallback', 'p1');
    expect(v.pathParams).toEqual({ stationId: 'st-1' });
    expect(v.queryParams).toEqual({ limit: '', page: '1' });
    expect(v.body).toBe('');
    expect(v.assertions).toEqual([{ kind: 'status', expected: '200' }]);
    expect(emptyFormFor(getStation, 'e', '').assertions).toEqual([]);
  });
  it('configured intent prefills selected profile, none intent leaves credentialRef empty', () => {
    expect(emptyFormFor(withExamples, 'e', 'p1')).toMatchObject({ authIntent: 'configured', credentialRef: 'p1' });
    expect(emptyFormFor(getStation, 'e', 'p1')).toMatchObject({ authIntent: 'none', credentialRef: '' });
  });
  it('toChanges returns only changed keys and undefined for no change', () => {
    const initial = base();
    expect(toChanges(initial, { ...initial }, 'col_1')).toBeUndefined();
    expect(toChanges(initial, { ...initial, name: 'other' }, 'col_1')).toEqual({ name: 'other' });
    const changed = toChanges(initial, { ...initial, queryParams: { q: '1' } }, 'col_1');
    expect(Object.keys(changed ?? {})).toEqual(['request']);
  });
  it('isMaterialChange true for request/assertions, false for name', () => {
    expect(isMaterialChange({ name: 'x' })).toBe(false);
    expect(isMaterialChange({ assertions: [] })).toBe(true);
    expect(isMaterialChange({ request: { environmentId: 'e', pathParams: {}, queryParams: {}, headers: {} } })).toBe(true);
    expect(isMaterialChange(undefined)).toBe(false);
  });
  it('fieldErrorsFrom maps details and issues to field keys', () => {
    expect(fieldErrorsFrom([{ path: 'request.queryParams.limit', message: 'bad' }, { path: 'request.queryParams.limit', message: 'second' }])).toEqual({ 'request.queryParams.limit': 'bad' });
    expect(fieldErrorsFrom([{ severity: 'error', code: 'no-assertions', path: 'assertions', message: 'none' }])).toEqual({ assertions: 'none' });
  });
  it('invalid JSON body is a client field error', () => {
    const r = toDraft('col_1', base({ body: '{' }));
    expect(r).toEqual({ ok: false, fieldErrors: { 'request.body': 'Body is not valid JSON' } });
    expect(toDraft('col_1', base({ name: ' ' })).ok).toBe(false);
    const status = toDraft('col_1', base({ assertions: [{ kind: 'status', expected: '2x' }] }));
    expect(status).toMatchObject({ ok: false, fieldErrors: { 'assertions.0.expected': expect.any(String) as string } });
  });
  it('intentionally invalid values (out-of-range) pass client checks unchanged', () => {
    const r = toDraft('col_1', base({ queryParams: { limit: '-9999' }, assertions: [{ kind: 'status', expected: '400' }] }));
    expect(r.ok && r.draft.request.queryParams).toEqual({ limit: '-9999' });
    expect(r.ok && r.draft.assertions).toEqual([{ type: 'status', expected: 400 }]);
  });
  it('schema assertion comes only from the documented response schema', () => {
    const v = emptyFormFor(withExamples, 'e', '');
    const ok = toDraft('col_1', { ...v, name: 'n', assertions: [{ kind: 'schema', source: 'response-schema', status: '200' }] }, withExamples);
    expect(ok.ok && ok.draft.assertions).toEqual([{ type: 'schema', schema: { type: 'object' } }]);
    expect(toDraft('col_1', { ...v, name: 'n', assertions: [{ kind: 'schema', source: 'response-schema', status: '404' }] }, withExamples).ok).toBe(false);
  });
  it('formFromStored round-trips and isDirty compares to initial', () => {
    const c = storedCase({ id: 'tcr_000000000000000a', assertions: [{ type: 'json-equals', path: '/a', expected: { x: 1 } }] });
    const v = formFromStored(c);
    expect(v.assertions).toEqual([{ kind: 'json-equals', path: '/a', expected: '{"x":1}' }]);
    expect(isDirty({ initial: v, values: v })).toBe(false);
    expect(isDirty({ initial: v, values: { ...v, notes: 'x' } })).toBe(true);
    expect(toChanges(v, v, 'col_1')).toBeUndefined();
  });
});
