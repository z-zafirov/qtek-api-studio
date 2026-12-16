import { dereference, validate } from '@scalar/openapi-parser';
import { AppError } from '../../http/errors.js';
import { findExternalRefs } from './policy.js';

/**
 * Our own pre-checks run before the library sees the document: version gate, then external refs
 * (and the nesting-depth guard), so an external $ref can never reach a library that might resolve it.
 */
export async function validateSpec(doc: Record<string, unknown>): Promise<{ doc: Record<string, unknown>; openapiVersion: string }> {
  if (doc['swagger'] !== undefined) {
    throw new AppError(400, 'SPEC_UNSUPPORTED_VERSION', 'Swagger 2.0 is not supported; provide an OpenAPI 3.0.x or 3.1.x document');
  }
  const version = doc['openapi'];
  if (typeof version !== 'string' || !/^3\.[01]\.\d+$/.test(version)) {
    const shown = typeof version === 'string' ? version.slice(0, 20) : 'missing';
    throw new AppError(400, 'SPEC_UNSUPPORTED_VERSION', `Unsupported OpenAPI version ${shown}`);
  }
  const external = findExternalRefs(doc);
  if (external.length > 0) {
    throw new AppError(
      400,
      'EXTERNAL_REF_BLOCKED',
      'External $ref values are not resolved; inline the referenced definitions',
      external.slice(0, 20).map((ref) => ({ path: '$ref', message: ref.slice(0, 200) })),
    );
  }
  const result = await validate(doc);
  if (!result.valid) {
    throw new AppError(
      400,
      'SPEC_INVALID',
      'OpenAPI document is not valid',
      (result.errors ?? []).slice(0, 20).map((e) => ({ path: Array.isArray(e.path) ? e.path.join('.') : (e.path ?? ''), message: String(e.message).slice(0, 200) })),
    );
  }
  const dereferenced = dereference(doc);
  const schema = dereferenced.schema;
  if (schema === undefined || schema === null || typeof schema !== 'object') {
    throw new AppError(400, 'SPEC_INVALID', 'OpenAPI document could not be dereferenced');
  }
  return { doc: schema as Record<string, unknown>, openapiVersion: version };
}
