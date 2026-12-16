import { isDeepStrictEqual } from 'node:util';

/** A value that does not survive `JSON.stringify` then `JSON.parse` (`-0`, `undefined`, `NaN`, functions, dates). */
export class UnserializableError extends Error {
  constructor() {
    super('Value does not round-trip through JSON');
    this.name = 'UnserializableError';
  }
}

const MAX_TITLE = 200;
const MAX_COMMENT = 120;
const MAX_FILENAME_STEM = 80 - '.spec.ts'.length;

/** A string as a TypeScript string literal. `JSON.stringify` escapes quotes, backslashes and line breaks. */
export const lit = (value: string): string => JSON.stringify(value);

/**
 * Structured data as source text. It goes in as a parsed string literal, never as an object literal,
 * so a `"__proto__"` key stays plain data. The value must round-trip, or the caller blocks the item.
 */
export function jsonData(value: unknown): string {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    // A cycle or a BigInt.
    throw new UnserializableError();
  }
  if (typeof text !== 'string' || !isDeepStrictEqual(JSON.parse(text), value)) throw new UnserializableError();
  return `JSON.parse(${lit(text)})`;
}

/** Control characters (C0, DEL, C1) and the JavaScript line separators U+2028 and U+2029. */
const isLineBreakOrControl = (code: number): boolean => code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;

export const safeTitle = (text: string): string =>
  Array.from(text, (ch) => (isLineBreakOrControl(ch.codePointAt(0) ?? 0) ? ' ' : ch))
    .join('')
    .slice(0, MAX_TITLE);

export const safeComment = (text: string): string => text.replace(/[^A-Za-z0-9 _.:/{}-]/g, '_').slice(0, MAX_COMMENT);

const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** `studio-<env>-<first 8 of the collection id>.spec.ts`, `[a-z0-9-]` only. */
export function safeFilename(environmentId: string, collectionId: string): string {
  const collection = slug(collectionId).slice(0, 8);
  const stem = `studio-${slug(environmentId)}-${collection}`.slice(0, MAX_FILENAME_STEM);
  return `${stem}.spec.ts`;
}
