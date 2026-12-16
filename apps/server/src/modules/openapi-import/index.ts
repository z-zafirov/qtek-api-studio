import { AppError, NotImplementedError } from '../../http/errors.js';

/** OpenAPI import: parse a spec into a normalized collection. External refs are never resolved. */
export const OPENAPI_IMPORT_POLICY = Object.freeze({
  allowExternalRefs: false,
  maxBytes: 1_048_576,
  maxDepth: 64,
});

export function findExternalRefs(doc: unknown, maxDepth: number = OPENAPI_IMPORT_POLICY.maxDepth): string[] {
  const found: string[] = [];
  const stack: { node: unknown; depth: number }[] = [{ node: doc, depth: 0 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop() as { node: unknown; depth: number };
    if (typeof node !== 'object' || node === null) continue;
    if (depth > maxDepth) {
      throw new AppError(400, 'VALIDATION_FAILED', 'OpenAPI document exceeds maximum nesting depth');
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string' && !value.startsWith('#')) found.push(value);
      stack.push({ node: value, depth: depth + 1 });
    }
  }
  return found;
}

export function importOpenApi(): never {
  throw new NotImplementedError('OpenAPI import is planned for W1');
}
