import { describe, expect, it } from 'vitest';
import { generateCollection } from './generate.js';

const meta = {
  provenance: { kind: 'file' as const, dataClass: 'local-file' as const, importedAt: '2026-12-16T00:00:00.000Z' },
  openapiVersion: '3.0.3',
  idSeed: 'seed',
};
const gen = (doc: Record<string, unknown>) => generateCollection({ openapi: '3.0.3', info: { title: 'T', version: '1' }, ...doc }, meta);
const ok = { '200': { description: 'ok' } };

describe('generateCollection', () => {
  it('lists methods in order, skips TRACE with a warning and groups by tag', () => {
    const { collection, warnings } = gen({
      tags: [{ name: 'a', description: 'A' }],
      paths: { '/x': { post: { tags: ['a'], responses: ok }, get: { responses: ok }, trace: { responses: ok } } },
    });
    expect(collection.operations.map((o) => `${o.method} ${o.path}`)).toEqual(['GET /x', 'POST /x']);
    expect(collection.operations[1]?.tags).toEqual(['a']);
    expect(collection.tags).toEqual([{ name: 'a', description: 'A' }]);
    expect(warnings).toContain('TRACE operation /x skipped: not permitted by policy');
  });
  it('merges path-level and operation-level parameters, with the operation overriding', () => {
    const { collection } = gen({
      paths: {
        '/x/{id}': {
          parameters: [
            { name: 'id', in: 'path', required: false, schema: { type: 'string' } },
            { name: 'q', in: 'query', description: 'path-level', schema: { type: 'string' } },
          ],
          get: { parameters: [{ name: 'q', in: 'query', description: 'op-level', required: true, schema: { type: 'string' } }], responses: ok },
        },
      },
    });
    const params = collection.operations[0]?.parameters ?? [];
    expect(params).toHaveLength(2);
    expect(params.find((p) => p.name === 'id')?.required).toBe(true);
    expect(params.find((p) => p.name === 'q')).toMatchObject({ description: 'op-level', required: true });
  });
  it('extracts request body and response schemas including default', () => {
    const { collection } = gen({
      paths: {
        '/x': {
          post: {
            requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' }, example: { a: 1 } } } },
            responses: { '201': { description: 'c', content: { 'application/json': { schema: { type: 'string' } } } }, default: { description: 'd' } },
          },
        },
      },
    });
    const op = collection.operations[0];
    expect(op?.requestSchema).toMatchObject({ required: true, content: { 'application/json': { example: { a: 1 } } } });
    expect(Object.keys(op?.responses ?? {})).toEqual(['201', 'default']);
    expect(op?.responses['201']?.statusCode).toBe('201');
  });
  it('handles security inheritance, [] override and optional {}', () => {
    const { collection } = gen({
      security: [{ B: [] }],
      components: { securitySchemes: { B: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, K: { type: 'apiKey', in: 'header', name: 'X-Key' } } },
      paths: {
        '/inherit': { get: { responses: ok } },
        '/public': { get: { security: [], responses: ok } },
        '/optional': { get: { security: [{ K: [] }, {}], responses: ok } },
      },
    });
    const by = Object.fromEntries(collection.operations.map((o) => [o.path, o.requiresAuth]));
    expect(by).toEqual({ '/inherit': true, '/public': false, '/optional': false });
    expect(collection.securitySchemes).toEqual([
      { name: 'B', type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      { name: 'K', type: 'apiKey', in: 'header', paramName: 'X-Key' },
    ]);
  });
  it('derives stable unique ids', () => {
    const doc = {
      paths: {
        '/fallback/v1/stations/{stationId}': { get: { responses: ok } },
        '/a': { get: { operationId: 'dup', responses: ok } },
        '/b': { get: { operationId: 'dup', responses: ok } },
        '/c': { get: { operationId: 'we ird/id', responses: ok } },
      },
    };
    const ids = gen(doc).collection.operations.map((o) => o.id);
    expect(ids).toEqual(['get_fallback_v1_stations_stationId', 'dup', 'dup_2', 'we_ird_id']);
    expect(gen(doc).collection.operations.map((o) => o.id)).toEqual(ids);
    expect(gen(doc).collection.operations[1]?.originalOperationId).toBe('dup');
    expect(gen(doc).collection.id).toBe(gen(doc).collection.id);
  });
  it('preserves constraints verbatim', () => {
    const schema = { anyOf: [{ type: 'string', minLength: 2, maxLength: 2 }, { type: 'null' }], title: 'Country' };
    const { collection } = gen({ paths: { '/x': { get: { parameters: [{ name: 'country', in: 'query', schema }], responses: ok } } } });
    expect(collection.operations[0]?.parameters[0]?.schema).toEqual(schema);
    expect(collection.operations[0]?.parameters[0]?.serialization.supported).toBe(true);
  });
  it('marks deepObject and content parameters unsupported with a warning', () => {
    const { collection, warnings } = gen({
      paths: {
        '/x': {
          get: {
            parameters: [
              { name: 'f', in: 'query', style: 'deepObject', schema: { type: 'object' } },
              { name: 'c', in: 'query', content: { 'application/json': { schema: { type: 'string' } } } },
              { name: 'arr', in: 'query', schema: { type: 'array', items: { type: 'string' } } },
            ],
            responses: ok,
          },
        },
      },
    });
    expect(collection.operations[0]?.parameters.map((p) => p.serialization.supported)).toEqual([false, false, false]);
    expect(warnings).toHaveLength(3);
  });
  it('records operation vs global security source and explicit anonymous', () => {
    const { collection } = gen({
      security: [{ g: [] }],
      paths: {
        '/a': { get: { responses: ok }, post: { security: [], responses: ok }, put: { security: [{ o: ['s'] }], responses: ok } },
      },
    });
    const by = (m: string) => collection.operations.find((o) => o.method === m);
    expect(by('GET')).toMatchObject({ securitySource: 'global', requiresAuth: true });
    expect(by('POST')).toMatchObject({ securitySource: 'operation', security: [], requiresAuth: false });
    expect(by('PUT')).toMatchObject({ securitySource: 'operation', requiresAuth: true });
    expect(collection.globalSecurity).toEqual([{ schemes: [{ name: 'g', scopes: [] }] }]);
    const none = gen({ paths: { '/a': { get: { responses: ok } } } }).collection;
    expect(none.operations[0]?.securitySource).toBe('none');
    expect(none.globalSecurity).toEqual([]);
  });
  it('marks optional {} auth as authOptional without requiresAuth', () => {
    const { collection } = gen({ paths: { '/a': { get: { security: [{}, { k: [] }], responses: ok }, post: { security: [{}], responses: ok } } } });
    expect(collection.operations[0]).toMatchObject({ authOptional: true, requiresAuth: false });
    expect(collection.operations[1]).toMatchObject({ authOptional: false, requiresAuth: false });
  });
  it('captures oauth2 flows, tokenUrl and scopes', () => {
    const { collection } = gen({
      components: {
        securitySchemes: {
          o: {
            type: 'oauth2',
            flows: { clientCredentials: { tokenUrl: 'https://t.example/token', scopes: { read: 'Read it', bare: 3 } } },
          },
          oidc: { type: 'openIdConnect', openIdConnectUrl: 'https://i.example/.well-known/openid-configuration' },
        },
      },
      paths: {},
    });
    const o = collection.securitySchemes.find((s) => s.name === 'o');
    expect(o?.flows).toEqual([
      { type: 'clientCredentials', tokenUrl: 'https://t.example/token', scopes: [{ name: 'read', description: 'Read it' }, { name: 'bare' }] },
    ]);
    expect(collection.securitySchemes.find((s) => s.name === 'oidc')?.openIdConnectUrl).toBe('https://i.example/.well-known/openid-configuration');
  });
  it('keeps AND within and OR across requirements', () => {
    const { collection } = gen({ paths: { '/a': { get: { security: [{ a: [], b: ['x'] }, { c: [] }, { zz: [] }], responses: ok } } } });
    expect(collection.operations[0]?.security).toEqual([
      { schemes: [{ name: 'a', scopes: [] }, { name: 'b', scopes: ['x'] }] },
      { schemes: [{ name: 'c', scopes: [] }] },
      { schemes: [{ name: 'zz', scopes: [] }] },
    ]);
  });
});
