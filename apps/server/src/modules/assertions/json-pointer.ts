type Resolved = { found: true; value: unknown } | { found: false; reason: 'invalid-pointer' | 'missing' };

/** RFC 6901 JSON Pointer. `""` is the root. Own properties only. */
export function resolvePointer(doc: unknown, pointer: string): Resolved {
  if (pointer === '') return { found: true, value: doc };
  if (!pointer.startsWith('/') || /~(?![01])/.test(pointer)) return { found: false, reason: 'invalid-pointer' };
  let current: unknown = doc;
  for (const raw of pointer.slice(1).split('/')) {
    const token = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(token) || Number(token) >= current.length) return { found: false, reason: 'missing' };
      current = current[Number(token)];
    } else if (typeof current === 'object' && current !== null && Object.hasOwn(current, token)) {
      current = (current as Record<string, unknown>)[token];
    } else return { found: false, reason: 'missing' };
  }
  return { found: true, value: current };
}
