import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { AppError } from '../../http/errors.js';
import { createOpenApiImporter, OPENAPI_IMPORT_POLICY, findExternalRefs } from './index.js';

describe('findExternalRefs', () => {
  it('finds external refs in nested objects and arrays and ignores local ones', () => {
    const doc = {
      a: { $ref: 'https://evil.test/x.json' },
      b: [{ c: { $ref: './other.yaml' } }, { $ref: 'other.json#/x' }],
      d: { $ref: '#/components/schemas/Ok' },
    };
    expect(findExternalRefs(doc).sort()).toEqual(['./other.yaml', 'https://evil.test/x.json', 'other.json#/x']);
  });
  it('throws VALIDATION_FAILED when nesting is too deep', () => {
    let doc: unknown = { $ref: '#/x' };
    for (let i = 0; i < 10; i++) doc = { n: doc };
    try {
      findExternalRefs(doc, 5);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('VALIDATION_FAILED');
    }
  });
});

describe('policy', () => {
  it('is frozen and refuses external refs', () => {
    expect(Object.isFrozen(OPENAPI_IMPORT_POLICY)).toBe(true);
    expect(OPENAPI_IMPORT_POLICY.allowExternalRefs).toBe(false);
  });
});

const fixtureText = readFileSync(new URL('../../../../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8');
const fixture = JSON.parse(fixtureText) as Record<string, unknown>;
let lookupCalls = 0;
const importer = createOpenApiImporter({
  specSources: [],
  outbound: {
    timeoutMs: 500,
    maxResponseBytes: 1_048_576,
    lookup: (_h, _o, cb) => {
      lookupCalls += 1;
      cb(null, []);
    },
  },
  now: () => new Date('2026-12-16T00:00:00.000Z'),
});
const importFile = (content: string) => importer.importSpec({ source: 'file', filename: 'spec.json', content });
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'none';
  } catch (err) {
    return err instanceof AppError ? err.code : 'other';
  }
};

describe('importSpec (file)', () => {
  it('imports JSON into a collection with 3 operations', async () => {
    const { collection } = await importFile(fixtureText);
    expect(collection.operations.map((o) => o.id)).toEqual(['listStations', 'getStation', 'listSessions']);
    expect(collection.provenance).toMatchObject({ kind: 'file', dataClass: 'local-file', importedAt: '2026-12-16T00:00:00.000Z' });
    expect(collection.declaredServers).toEqual([{ url: 'http://127.0.0.1:4010' }]);
  });
  it('imports the same document as YAML with identical operations', async () => {
    const json = await importFile(fixtureText);
    const yaml = await importFile(stringify(fixture));
    expect(yaml.collection.operations).toEqual(json.collection.operations);
    expect(yaml.collection.id).toBe(json.collection.id);
  });
  it.each([
    ['invalid JSON', '{"openapi": '],
    ['a non-object', '[1,2]'],
    ['a missing info', JSON.stringify({ openapi: '3.0.3', paths: {} })],
    ['3.0.3 without paths', JSON.stringify({ openapi: '3.0.3', info: { title: 't', version: '1' } })],
  ])('rejects %s as SPEC_INVALID', async (_n, text) => {
    expect(await code(importFile(text))).toBe('SPEC_INVALID');
  });
  it('gives validation details', async () => {
    try {
      await importFile(JSON.stringify({ openapi: '3.0.3', info: { title: 't', version: '1' } }));
      expect.unreachable();
    } catch (err) {
      expect((err as AppError).details?.length).toBeGreaterThan(0);
    }
  });
  it.each([{ swagger: '2.0' }, { openapi: '4.0.0' }])('rejects unsupported version %j', async (v) => {
    expect(await code(importFile(JSON.stringify({ ...v, info: { title: 't', version: '1' }, paths: {} })))).toBe('SPEC_UNSUPPORTED_VERSION');
  });
  it('blocks external refs without any lookup', async () => {
    lookupCalls = 0;
    for (const ref of ['https://evil.test/x.json#/A', 'other.yaml#/B']) {
      const doc = { ...fixture, components: { schemas: { Bad: { $ref: ref } } } };
      expect(await code(importFile(JSON.stringify(doc)))).toBe('EXTERNAL_REF_BLOCKED');
    }
    expect(lookupCalls).toBe(0);
  });
  it('rejects content over 1 MiB with PAYLOAD_TOO_LARGE', async () => {
    expect(await code(importFile(' '.repeat(1_048_577)))).toBe('PAYLOAD_TOO_LARGE');
  });
  it('rejects a YAML alias bomb as SPEC_INVALID', async () => {
    const lines = ['a: &a [x,x,x,x,x,x,x,x,x]'];
    for (let i = 0; i < 12; i++) lines.push(`l${i}: &l${i} [${Array(9).fill(i === 0 ? '*a' : `*l${i - 1}`).join(',')}]`);
    expect(await code(importFile(`openapi: 3.0.3\n${lines.join('\n')}`))).toBe('SPEC_INVALID');
  });
  const withSchemas = (schemas: unknown, paths: unknown): string =>
    JSON.stringify({ openapi: '3.0.3', info: { title: 't', version: '1' }, paths, components: { schemas } });
  const okResponse = (name: string) => ({ '200': { description: 'ok', content: { 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } } } });
  it('survives a self-recursive schema with a circular marker and stays JSON-serialisable', async () => {
    const text = withSchemas(
      { Node: { type: 'object', properties: { children: { type: 'array', items: { $ref: '#/components/schemas/Node' } } } } },
      { '/n': { get: { responses: okResponse('Node') } } },
    );
    const { collection } = await importFile(text);
    expect(JSON.stringify(collection)).toContain('x-studio-circular');
    const schema = collection.operations[0]?.responses['200']?.content?.['application/json']?.schema;
    expect(schema).toEqual({
      type: 'object',
      properties: { children: { type: 'array', items: { 'x-studio-circular': true } } },
    });
  });
  it('marks a linked-list cycle at the recursive schema, not at its properties map', async () => {
    const text = withSchemas(
      { N: { type: 'object', properties: { next: { $ref: '#/components/schemas/N' } } } },
      { '/n': { get: { responses: okResponse('N') } } },
    );
    const { collection } = await importFile(text);
    const schema = collection.operations[0]?.responses['200']?.content?.['application/json']?.schema;
    expect(schema).toEqual({ type: 'object', properties: { next: { 'x-studio-circular': true } } });
  });
  it('copies a schema used by two operations completely, without circular markers', async () => {
    const text = withSchemas(
      { Item: { type: 'object', properties: { id: { type: 'string' } } } },
      { '/a': { get: { responses: okResponse('Item') } }, '/b': { get: { responses: okResponse('Item') } } },
    );
    const { collection } = await importFile(text);
    const schemas = collection.operations.map((o) => o.responses['200']?.content['application/json']?.schema);
    expect(schemas[0]).toEqual({ type: 'object', properties: { id: { type: 'string' } } });
    expect(schemas[1]).toEqual(schemas[0]);
  });
});
