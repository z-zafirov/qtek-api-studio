import { parse as parseYaml } from 'yaml';
import { AppError } from '../../http/errors.js';
import { OPENAPI_IMPORT_POLICY } from './policy.js';

export function parseSpecText(text: string, hint: 'json' | 'yaml' | 'auto' = 'auto'): Record<string, unknown> {
  if (Buffer.byteLength(text, 'utf8') > OPENAPI_IMPORT_POLICY.maxBytes) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'OpenAPI document exceeds the 1 MiB limit');
  }
  const asJson = hint === 'json' || (hint === 'auto' && text.trimStart().startsWith('{'));
  let doc: unknown;
  try {
    // Any exception is a parse failure: yaml 2.x throws a plain ReferenceError for alias bombs.
    doc = asJson ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 50, uniqueKeys: true, schema: 'core' });
  } catch (err) {
    const detail = err instanceof Error ? err.message.split('\n')[0] ?? 'parse error' : 'parse error';
    throw new AppError(400, 'SPEC_INVALID', `Document could not be parsed as ${asJson ? 'JSON' : 'YAML'}`, [
      { path: '', message: detail.slice(0, 200) },
    ]);
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    throw new AppError(400, 'SPEC_INVALID', 'OpenAPI document must be an object');
  }
  return doc as Record<string, unknown>;
}
