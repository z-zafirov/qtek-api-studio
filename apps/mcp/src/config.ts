import { z } from 'zod';

export interface McpConfig {
  /** Origin of the Studio API, without a trailing slash. */
  studioUrl: string;
}

export class McpConfigError extends Error {}

const DEFAULT_STUDIO_URL = 'http://127.0.0.1:3001';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

const StudioUrlSchema = z.string().transform((value, ctx) => {
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {
    url = undefined;
  }
  if (
    url === undefined ||
    url.protocol !== 'http:' ||
    !LOOPBACK_HOSTS.has(url.hostname) ||
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    ctx.addIssue({ code: 'custom', message: 'not a loopback http origin' });
    return z.NEVER;
  }
  return url.origin;
});

export function loadMcpConfig(env: Record<string, string | undefined>): McpConfig {
  const parsed = StudioUrlSchema.safeParse(env['STUDIO_URL'] ?? DEFAULT_STUDIO_URL);
  if (!parsed.success) throw new McpConfigError(`STUDIO_URL must be a loopback http origin such as ${DEFAULT_STUDIO_URL}`);
  return { studioUrl: parsed.data };
}
