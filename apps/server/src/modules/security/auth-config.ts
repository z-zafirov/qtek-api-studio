import { readFileSync } from 'node:fs';
import { ApiIdentitySchema, AuthorizationRuleSchema, type AuthorizationRule, type TargetConfig } from '@studio/contracts';
import { z } from 'zod';
import { ConfigError } from '../../config/env.js';

const EnvNameSchema = z.string().regex(/^[A-Z][A-Z0-9_]{2,63}$/);
const ProfileIdSchema = z
  .string()
  .regex(/^[a-z0-9-]{1,64}$/)
  .refine((id) => id !== 'anonymous', 'profile id must not be "anonymous"');

const base = { id: ProfileIdSchema, label: z.string().min(1).max(200), environmentId: z.string().min(1) };

export const CredentialProfileConfigSchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('static-bearer'), tokenEnv: EnvNameSchema }).strict(),
  z.object({ ...base, kind: z.literal('basic'), usernameEnv: EnvNameSchema, passwordEnv: EnvNameSchema }).strict(),
  z
    .object({
      ...base,
      kind: z.literal('token-acquisition'),
      api: ApiIdentitySchema,
      tokenOperation: z.object({ method: z.literal('POST'), path: z.string().startsWith('/') }).strict(),
      usernameEnv: EnvNameSchema,
      passwordEnv: EnvNameSchema,
      request: z
        .object({
          contentType: z.literal('application/json'),
          usernameField: z.string().min(1),
          passwordField: z.string().min(1),
        })
        .strict(),
      response: z
        .object({
          tokenField: z.string().min(1),
          tokenTypeField: z.string().min(1).optional(),
          expiresInField: z.string().min(1),
        })
        .strict(),
    })
    .strict(),
]);
export type CredentialProfileConfig = z.infer<typeof CredentialProfileConfigSchema>;

export const AuthConfigFileSchema = z
  .object({
    _label: z.string().optional(),
    profiles: z.array(CredentialProfileConfigSchema).max(20),
    rules: z.array(AuthorizationRuleSchema).max(200),
  })
  .strict();

export interface AuthConfig {
  profiles: CredentialProfileConfig[];
  rules: AuthorizationRule[];
  /** Per profile id: missing environment variables, by name only. Never a value. */
  configErrors: Record<string, string[]>;
}

export function profileEnvNames(p: CredentialProfileConfig): string[] {
  if (p.kind === 'static-bearer') return [p.tokenEnv];
  return [p.usernameEnv, p.passwordEnv];
}

/** Called at use time; the value is never cached outside the Authentication Manager. */
export function readSecret(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const v = env[name];
  return v === undefined || v === '' ? undefined : v;
}

function fail(issues: string[]): never {
  throw new ConfigError(issues);
}

export function loadAuthConfig(
  path: string | undefined,
  registry: readonly TargetConfig[],
  env: NodeJS.ProcessEnv = process.env,
): AuthConfig {
  if (path === undefined) return { profiles: [], rules: [], configErrors: {} };

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fail(['STUDIO_AUTH_CONFIG file is missing or is not valid JSON']);
  }
  const parsed = AuthConfigFileSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(
      parsed.error.issues.map((i) => `STUDIO_AUTH_CONFIG ${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  const { profiles, rules } = parsed.data;

  const issues: string[] = [];
  const envById = new Map(registry.map((t) => [t.id, t]));
  const profileIds = new Set<string>();
  for (const p of profiles) {
    if (profileIds.has(p.id)) issues.push(`duplicate profile id "${p.id}"`);
    profileIds.add(p.id);
    if (!envById.has(p.environmentId)) issues.push(`profile "${p.id}" names unknown environment "${p.environmentId}"`);
  }
  const ruleIds = new Set<string>();
  for (const r of rules) {
    if (ruleIds.has(r.id)) issues.push(`duplicate rule id "${r.id}"`);
    ruleIds.add(r.id);
    const target = envById.get(r.environmentId);
    if (target === undefined) {
      issues.push(`rule "${r.id}" names unknown environment "${r.environmentId}"`);
    } else {
      for (const op of r.operations) {
        if (!target.allowedMethods.includes(op.method)) {
          issues.push(`rule "${r.id}" uses ${op.method}, which environment "${r.environmentId}" does not allow`);
        }
      }
    }
    for (const ref of r.credentialRefs) {
      if (ref !== 'anonymous' && !profileIds.has(ref)) issues.push(`rule "${r.id}" names unknown profile "${ref}"`);
    }
  }
  if (issues.length > 0) fail(issues);

  const configErrors: Record<string, string[]> = {};
  for (const p of profiles) {
    const missing = profileEnvNames(p)
      .filter((name) => readSecret(env, name) === undefined)
      .map((name) => `${name} is not set`);
    if (missing.length > 0) configErrors[p.id] = missing;
  }
  return { profiles, rules, configErrors };
}

export { createProfileCredentialStore } from './credentials.js';
