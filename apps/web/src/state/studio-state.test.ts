import type { ApiCollection, ApiOperation, EnvironmentSummary } from '@studio/contracts';
import { describe, expect, it } from 'vitest';
import {
  bodyJsonError,
  defaultEnvironmentId,
  draftFromOperation,
  groupOperations,
  initialStudioState,
  missingRequired,
  studioReducer,
  toExecuteRequest,
  type StudioState,
} from './studio-state.js';

const param = (name: string, location: 'path' | 'query' | 'header', over: Record<string, unknown> = {}) => ({
  name,
  in: location,
  required: false,
  deprecated: false,
  serialization: { style: 'form', explode: true, supported: true },
  ...over,
});
const op = (over: Partial<ApiOperation> & Pick<ApiOperation, 'id' | 'path'>): ApiOperation => ({
  method: 'GET',
  tags: [],
  deprecated: false,
  security: [],
  requiresAuth: false,
  parameters: [],
  responses: {},
  ...over,
});
const getStation = op({
  id: 'getStation',
  path: '/stations/{id}',
  tags: ['stations'],
  summary: 'Fetch one',
  parameters: [param('id', 'path', { required: true, example: 'st-1' }), param('page', 'query', { schema: { type: 'integer', default: 1 } }), param('q', 'query', { examples: { a: { value: 'zz' } } })],
});
const create = op({
  id: 'create',
  method: 'POST',
  path: '/things',
  requestSchema: { required: true, content: { 'application/json': { example: { a: 1 } } } },
});
const collection = (dataClass: 'live' | 'synthetic' | 'local-file' = 'synthetic'): ApiCollection => ({
  id: 'col_1',
  title: 'T',
  version: '1',
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass, importedAt: '2026-12-16T00:00:00.000Z' },
  declaredServers: [],
  tags: [],
  securitySchemes: [],
  operations: [getStation, create, op({ id: 'health', path: '/health' })],
});
const env = (id: string, mode: 'live' | 'offline', status: 'enabled' | 'disabled' = 'enabled'): EnvironmentSummary => ({
  id,
  label: id,
  status,
  verification: mode === 'offline' ? 'synthetic-fallback' : 'verified',
  mode,
  allowedMethods: ['GET'],
});
const envs = [env('qacraft-charge', 'live', 'disabled'), env('charge-fallback', 'offline'), env('charge-demo', 'live')];

describe('draftFromOperation and request building', () => {
  it('prefills from example, examples, schema default, then empty', () => {
    const d = draftFromOperation(getStation, 'charge-fallback');
    expect(d.pathParams).toEqual({ id: 'st-1' });
    expect(d.queryParams).toEqual({ page: '1', q: 'zz' });
    expect(draftFromOperation(create, 'e').body).toBe(JSON.stringify({ a: 1 }, null, 2));
  });
  it('lists missing required parameters and the body', () => {
    const d = { ...draftFromOperation(getStation, 'e'), pathParams: { id: ' ' } };
    expect(missingRequired(getStation, d)).toEqual(['id']);
    expect(missingRequired(create, { ...draftFromOperation(create, 'e'), body: '' })).toEqual(['body']);
  });
  it('drops empty values when building the request', () => {
    const d = { ...draftFromOperation(getStation, 'e'), queryParams: { page: '', q: 'x' } };
    expect(toExecuteRequest(d, 'col_1', 'getStation')).toEqual({
      collectionId: 'col_1',
      operationId: 'getStation',
      environmentId: 'e',
      pathParams: { id: 'st-1' },
      queryParams: { q: 'x' },
      headers: {},
    });
  });
  it('parses the body and detects invalid JSON', () => {
    const d = { ...draftFromOperation(create, 'e'), credentialRef: 'ref1' };
    expect(toExecuteRequest(d, 'c', 'create')).toMatchObject({ body: { a: 1 }, credentialRef: 'ref1' });
    expect(bodyJsonError({ ...d, body: '{' })).toBe('Body is not valid JSON');
    expect(bodyJsonError(d)).toBeNull();
  });
});

describe('groupOperations', () => {
  it('groups by first tag with an untagged default group and filters case-insensitively', () => {
    expect(groupOperations(collection(), '').map((g) => g.tag)).toEqual(['stations', 'default']);
    expect(groupOperations(collection(), 'FETCH ONE')[0]?.operations.map((o) => o.id)).toEqual(['getStation']);
    expect(groupOperations(collection(), 'THINGS')[0]?.operations.map((o) => o.id)).toEqual(['create']);
    expect(groupOperations(collection(), 'zzz')).toEqual([]);
  });
});

describe('defaultEnvironmentId', () => {
  it('prefers the fallback for synthetic and local-file, and a live environment for live', () => {
    expect(defaultEnvironmentId(collection('synthetic'), envs)).toBe('charge-fallback');
    expect(defaultEnvironmentId(collection('local-file'), envs)).toBe('charge-fallback');
    expect(defaultEnvironmentId(collection('live'), envs)).toBe('charge-demo');
  });
  it('never offers a disabled environment', () => {
    expect(defaultEnvironmentId(collection('live'), [env('qacraft-charge', 'live', 'disabled')])).toBe('');
  });
});

describe('studioReducer', () => {
  const loaded = (): StudioState => studioReducer({ ...initialStudioState, environments: envs, loadToken: 1 }, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } });
  it('handles import transitions', () => {
    expect(studioReducer(initialStudioState, { type: 'import-started', token: 1 }).importStatus).toEqual({ kind: 'loading' });
    const ok = loaded();
    expect(ok.importStatus).toMatchObject({ kind: 'ok', title: 'T', operationCount: 3, dataClass: 'synthetic' });
    expect(ok.collections).toHaveLength(1);
    const failed = studioReducer(ok, { type: 'import-failed', token: 1, error: { code: 'SPEC_INVALID', message: 'm' } });
    expect(failed.importStatus).toMatchObject({ kind: 'error' });
    expect(failed.activeCollection).toBeDefined();
  });
  it('selecting an operation populates the draft with the default environment', () => {
    const s = studioReducer(loaded(), { type: 'operation-selected', operationId: 'getStation' });
    expect(s.draft).toMatchObject({ environmentId: 'charge-fallback', pathParams: { id: 'st-1' } });
    expect(studioReducer(s, { type: 'param-changed', location: 'pathParams', name: 'id', value: 'x' }).draft?.pathParams['id']).toBe('x');
  });
  it('selecting a new collection resets the selection', () => {
    const selected = studioReducer(loaded(), { type: 'operation-selected', operationId: 'getStation' });
    const next = studioReducer(studioReducer(selected, { type: 'collection-open-started', token: 2 }), { type: 'collection-opened', token: 2, collection: collection('live') });
    expect(next.selectedOperationId).toBeUndefined();
    expect(next.draft).toBeUndefined();
    expect(next.execution).toEqual({ kind: 'idle' });
  });
  it('handles execute transitions', () => {
    const s = studioReducer(initialStudioState, { type: 'execute-started', token: 1 });
    expect(s.execution).toEqual({ kind: 'loading' });
    expect(studioReducer(s, { type: 'execute-failed', token: 1, error: { code: 'X', message: 'm' } }).execution).toMatchObject({ kind: 'error' });
  });
  it('drops an execute result that arrives after the selection changed', () => {
    const selected = studioReducer(loaded(), { type: 'operation-selected', operationId: 'getStation' });
    const sending = studioReducer(selected, { type: 'execute-started', token: 5 });
    const moved = studioReducer(sending, { type: 'operation-selected', operationId: 'health' });
    const late = studioReducer(moved, { type: 'execute-failed', token: 5, error: { code: 'X', message: 'm' } });
    expect(late.execution).toEqual({ kind: 'idle' });
  });
  it('clears a loading import when a collection-open supersedes it', () => {
    const importing = studioReducer(initialStudioState, { type: 'import-started', token: 1 });
    const opening = studioReducer(importing, { type: 'collection-open-started', token: 2 });
    expect(opening.importStatus).toEqual({ kind: 'idle' });
    expect(studioReducer(opening, { type: 'import-succeeded', token: 1, response: { collection: collection(), warnings: [] } }).activeCollection).toBeUndefined();
  });
  it('keeps a locally imported collection when the initial list resolves later', () => {
    const s = studioReducer(loaded(), { type: 'collections-loaded', collections: [] });
    expect(s.collections).toHaveLength(1);
  });
  it('drops a collection-open that resolves after a newer import started', () => {
    const opening = studioReducer(initialStudioState, { type: 'collection-open-started', token: 1 });
    const importing = studioReducer(opening, { type: 'import-started', token: 2 });
    const late = studioReducer(importing, { type: 'collection-opened', token: 1, collection: collection('live') });
    expect(late.activeCollection).toBeUndefined();
    const done = studioReducer(importing, { type: 'import-succeeded', token: 2, response: { collection: collection(), warnings: [] } });
    expect(studioReducer(done, { type: 'collection-opened', token: 1, collection: collection('live') }).activeCollection?.provenance.dataClass).toBe('synthetic');
  });
});
