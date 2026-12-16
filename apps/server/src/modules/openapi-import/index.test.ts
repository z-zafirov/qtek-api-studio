import { describe, expect, it } from 'vitest';
import { AppError, NotImplementedError } from '../../http/errors.js';
import { OPENAPI_IMPORT_POLICY, findExternalRefs, importOpenApi } from './index.js';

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

describe('policy and stub', () => {
  it('is frozen and refuses external refs', () => {
    expect(Object.isFrozen(OPENAPI_IMPORT_POLICY)).toBe(true);
    expect(OPENAPI_IMPORT_POLICY.allowExternalRefs).toBe(false);
  });
  it('importOpenApi is not implemented', () => {
    expect(() => importOpenApi()).toThrow(NotImplementedError);
  });
});
