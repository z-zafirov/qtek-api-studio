import {
  ExportPlaywrightResponseSchema,
  type ApiCollection,
  type ApprovedEnvironment,
  type ExportPlaywrightRequest,
  type ExportPlaywrightResponse,
  type ExportSetup,
  type TargetConfig,
} from '@studio/contracts';
import { prepareRun, type ProposalLookup } from '../test-runs/prepare.js';
import type { SyntheticPairwiseFixture } from '../test-design/synthetic-fixture.js';
import { planCases } from './plan.js';
import { renderSuite } from './render.js';
import { safeFilename, safeTitle } from './serialize.js';

export interface ExportInput {
  request: ExportPlaywrightRequest;
  collection: ApiCollection | undefined;
  registry: readonly TargetConfig[];
  syntheticPairwise: SyntheticPairwiseFixture;
  /** Server-issued AI proposals; a reviewed one exports, an unreviewed one becomes `test.skip` (D-30 (2)). */
  proposals?: ProposalLookup;
}

const MAX_WARNINGS = 100;
const MAX_WARNING_LENGTH = 500;
const DEPENDENCIES = ['@playwright/test@1.66.0', 'ajv@8.20.0'];

/** Every enabled registry entry with an origin; a disabled environment (for example `qacraft-charge`) is never embedded. */
export function approvedEnvironments(registry: readonly TargetConfig[]): ApprovedEnvironment[] {
  return registry.flatMap((t) =>
    t.status === 'enabled' && t.origin !== undefined ? [{ id: t.id, origin: t.origin, allowedMethods: [...t.allowedMethods], verification: t.verification }] : [],
  );
}

function clampWarnings(warnings: string[]): string[] {
  const clipped = warnings.map((w) => (w.length > MAX_WARNING_LENGTH ? `${w.slice(0, MAX_WARNING_LENGTH - 1)}…` : w));
  return clipped.length <= MAX_WARNINGS ? clipped : [...clipped.slice(0, MAX_WARNINGS - 1), `${clipped.length - MAX_WARNINGS + 1} more warnings omitted`];
}

function buildSetup(environmentId: string, filename: string, approved: ApprovedEnvironment[], needsToken: boolean): ExportSetup {
  const envVars: ExportSetup['envVars'] = [
    {
      name: 'STUDIO_ENVIRONMENT_ID',
      required: false,
      description: `Target environment. Default ${environmentId}. Approved ids: ${approved.map((a) => a.id).join(', ')}.`,
    },
  ];
  if (needsToken) {
    envVars.push({
      name: 'STUDIO_BEARER_TOKEN',
      required: true,
      description: 'Bearer token for operations that need authentication. Read from the environment; never stored in the file.',
    });
  }
  return {
    dependencies: DEPENDENCIES,
    envVars,
    command: `STUDIO_ENVIRONMENT_ID=${environmentId} npx playwright test ${filename}`,
    notes: [
      'The suite is API-only: no browser is needed.',
      'The target must be running. For the local fallback: PORT=3001 npm run dev.',
      'The CH-07 case fails by design (it expects status 418); it is a demonstration, not a Charge defect.',
      'Redirects are never followed: a 3xx answer is returned as the response.',
      'When STUDIO_BEARER_TOKEN is set, use the list or JSON reporter, not the HTML reporter: Playwright records request headers, including the token, in the HTML report and in traces of a failed call. The suite turns tracing off.',
    ],
  };
}

/**
 * Pure and deterministic. Reuses `prepareRun`, so only cases the server generated can be exported and every refusal
 * (404, 400, 403) is the one a run would give. Nothing is executed or stored, and no credential value is ever read.
 */
export function exportPlaywright(input: ExportInput): ExportPlaywrightResponse {
  const prepared = prepareRun(input);
  const { cases, warnings } = planCases(prepared, input.registry);
  const approved = approvedEnvironments(input.registry);
  const filename = safeFilename(prepared.environment.id, prepared.collection.id);
  const source = renderSuite({
    header: { environmentId: prepared.environment.id, verification: prepared.environment.verification },
    runtime: {
      approved: Object.fromEntries(approved.map(({ id, ...rest }) => [id, rest])),
      defaultEnvironmentId: prepared.environment.id,
    },
    cases,
  });
  return ExportPlaywrightResponseSchema.parse({
    filename,
    source,
    environmentId: prepared.environment.id,
    dataSource: prepared.environment.verification === 'synthetic-fallback' ? 'fallback' : 'live',
    approvedEnvironments: approved,
    cases: cases.map((c) => ({
      caseId: c.caseId,
      operationId: c.operationId,
      title: safeTitle(c.title),
      method: c.method,
      pathTemplate: c.pathTemplate,
      status: c.status,
      ...(c.reason === undefined ? {} : { reason: c.reason }),
      intentionalFailure: c.intentionalFailure,
      requiresAuth: c.requiresAuth,
      assertions: c.assertions,
    })),
    warnings: clampWarnings(warnings),
    setup: buildSetup(
      prepared.environment.id,
      filename,
      approved,
      cases.some((c) => c.status === 'exported' && c.requiresAuth),
    ),
  });
}
