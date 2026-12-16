/** Key names (lower case) whose values are always masked in response bodies. */
export const REDACTED_KEY_NAMES: readonly string[] = [
  'password',
  'secret',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'api_key',
  'apikey',
  'authorization',
  'cookie',
  'set-cookie',
  'client_secret',
  'private_key',
];
const REDACTED_KEYS = new Set(REDACTED_KEY_NAMES);
export const REDACTED = '[REDACTED]';

/** Replaces every occurrence of a known secret value; empty secrets are ignored. */
export function redactText(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret !== '') out = out.split(secret).join(REDACTED);
  }
  return out;
}

/** Deep copy with sensitive keys masked (plus `extraKeys`, case-insensitive) and known secret values removed from every string. */
export function redactJson(value: unknown, secrets: readonly string[], extraKeys: readonly string[] = []): unknown {
  const masked = extraKeys.length === 0 ? REDACTED_KEYS : new Set([...REDACTED_KEYS, ...extraKeys.map((k) => k.toLowerCase())]);
  return redactWith(value, secrets, masked);
}

function redactWith(value: unknown, secrets: readonly string[], masked: ReadonlySet<string>): unknown {
  if (typeof value === 'string') return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redactWith(v, secrets, masked));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      Object.defineProperty(out, redactText(key, secrets), {
        value: masked.has(key.toLowerCase()) ? REDACTED : redactWith(v, secrets, masked),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  return value;
}
