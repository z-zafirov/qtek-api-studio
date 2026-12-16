import { describe, expect, it } from 'vitest';
import { ApiCollectionSchema, ImportRequestSchema, ImportResponseSchema } from './collections.js';

describe('ImportRequestSchema', () => {
  it('discriminates on source', () => {
    expect(ImportRequestSchema.parse({ source: 'file', filename: 'a.json', content: '{}' }).source).toBe('file');
    expect(ImportRequestSchema.parse({ source: 'spec-url', url: 'https://a.test/x' }).source).toBe('spec-url');
    expect(ImportRequestSchema.parse({ source: 'swagger-ui-url', url: 'https://a.test/docs' }).source).toBe('swagger-ui-url');
  });
  it('rejects unknown sources, extra keys and oversized urls', () => {
    expect(ImportRequestSchema.safeParse({ source: 'ftp', url: 'x' }).success).toBe(false);
    expect(ImportRequestSchema.safeParse({ source: 'spec-url', url: 'x', extra: 1 }).success).toBe(false);
    expect(ImportRequestSchema.safeParse({ source: 'spec-url', url: 'x'.repeat(2049) }).success).toBe(false);
    expect(ImportRequestSchema.safeParse({ source: 'file', filename: '', content: '' }).success).toBe(false);
  });
});

describe('ApiCollectionSchema', () => {
  it('round-trips a collection', () => {
    const collection = ApiCollectionSchema.parse({
      id: 'col_1',
      title: 'T',
      version: '1',
      openapiVersion: '3.0.3',
      provenance: { kind: 'file', dataClass: 'local-file', filename: 'a.json', importedAt: '2026-12-16T00:00:00.000Z' },
      declaredServers: [],
      tags: [],
      securitySchemes: [],
      operations: [{ id: 'op', method: 'GET', path: '/x', parameters: [], responses: {} }],
    });
    const response = ImportResponseSchema.parse({ collection, warnings: [] });
    expect(ImportResponseSchema.parse(JSON.parse(JSON.stringify(response)))).toEqual(response);
  });
});
