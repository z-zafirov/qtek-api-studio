import { z } from 'zod';

export const TargetVerificationSchema = z.enum(['synthetic-fallback', 'unverified', 'verified']);

const MethodSchema = z.enum(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']);

export const TargetConfigSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    label: z.string(),
    status: z.enum(['enabled', 'disabled']),
    verification: TargetVerificationSchema,
    origin: z.string().optional(),
    allowedMethods: z.array(MethodSchema).default(['GET']),
    notes: z.string().optional(),
    allowPrivateNetwork: z.boolean().optional(),
  })
  .superRefine((target, ctx) => {
    if (target.allowPrivateNetwork === true && target.verification !== 'synthetic-fallback') {
      ctx.addIssue({
        code: 'custom',
        path: ['allowPrivateNetwork'],
        message: 'allowPrivateNetwork is only permitted for synthetic-fallback targets',
      });
    }
    if (target.status === 'enabled') {
      if (target.origin === undefined) {
        ctx.addIssue({ code: 'custom', path: ['origin'], message: 'An enabled target requires an origin' });
      }
      if (target.verification === 'unverified') {
        ctx.addIssue({ code: 'custom', path: ['verification'], message: 'An unverified target cannot be enabled' });
      }
    }
    if (target.verification === 'unverified' && target.origin !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['origin'], message: 'An unverified target must not carry an origin' });
    }
    if (target.origin !== undefined) {
      let url: URL;
      try {
        url = new URL(target.origin);
      } catch {
        ctx.addIssue({ code: 'custom', path: ['origin'], message: 'Origin is not a valid URL' });
        return;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        ctx.addIssue({ code: 'custom', path: ['origin'], message: 'Origin must use http or https' });
      }
      if (url.username !== '' || url.password !== '') {
        ctx.addIssue({ code: 'custom', path: ['origin'], message: 'Origin must not contain credentials' });
      }
      if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
        ctx.addIssue({ code: 'custom', path: ['origin'], message: 'Origin must not contain a path, query or hash' });
      }
      if (url.origin !== target.origin) {
        ctx.addIssue({ code: 'custom', path: ['origin'], message: 'Origin must be in canonical form' });
      }
    }
  });
export type TargetConfig = z.infer<typeof TargetConfigSchema>;

export const TargetRegistrySchema = z.array(TargetConfigSchema).superRefine((targets, ctx) => {
  const seen = new Set<string>();
  targets.forEach((target, index) => {
    if (seen.has(target.id)) {
      ctx.addIssue({ code: 'custom', path: [index, 'id'], message: `Duplicate target id: ${target.id}` });
    }
    seen.add(target.id);
  });
});

export type TargetSummary = Pick<TargetConfig, 'id' | 'label' | 'status' | 'verification'>;

export const EnvironmentSummarySchema = z
  .object({
    id: z.string(),
    label: z.string(),
    status: z.enum(['enabled', 'disabled']),
    verification: TargetVerificationSchema,
    /** `offline` exactly when the target is a synthetic FALLBACK. */
    mode: z.enum(['live', 'offline']),
    origin: z.string().optional(),
    allowedMethods: z.array(MethodSchema),
  })
  .strict();
export type EnvironmentSummary = z.infer<typeof EnvironmentSummarySchema>;

export const EnvironmentListResponseSchema = z.object({ environments: z.array(EnvironmentSummarySchema) }).strict();
export type EnvironmentListResponse = z.infer<typeof EnvironmentListResponseSchema>;
