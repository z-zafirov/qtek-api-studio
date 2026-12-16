import {
  AI_MAX_PROPOSALS,
  AI_MAX_REJECTED_REASON,
  AI_MAX_SUGGESTIONS,
  AI_MAX_SUGGESTION_LENGTH,
  AI_MAX_SUMMARY_LENGTH,
  AiProposedTestSchema,
  TestCaseSchema,
  type AiAction,
  type AiContext,
  type AiProposedTest,
  type AiRejectedProposal,
  type ApiCollection,
  type ApiOperation,
} from '@studio/contracts';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../../http/errors.js';
import { checkRequestShape } from '../execution/request-plan.js';
import { contextText } from './context.js';

export interface ProposalContext {
  action: AiAction;
  context: AiContext;
  collection: ApiCollection;
  operation: ApiOperation;
  environmentId: string;
  label: 'MOCK' | 'LIVE';
}

export interface ValidatedOutput {
  summary: string;
  suggestions: string[];
  proposedTests: AiProposedTest[];
  rejected: AiRejectedProposal[];
}

const MAX_DETAILS = 20;
const PREFIX = { MOCK: 'MOCK: ', LIVE: 'AI (live): ' } as const;

type Issue = { code: string; path: PropertyKey[]; message: string };
/** Zod names the offending key in `unrecognized_keys`; provider-supplied text is never echoed. */
const issueMessage = (issue: Issue): string => (issue.code === 'unrecognized_keys' ? 'Unrecognized key' : issue.message);
const KEYED_BY_PROVIDER = new Set(['pathParams', 'queryParams', 'headers', 'body']);
/** Record keys come from the provider, so they are replaced; only the field names the schema defines are shown. */
const issuePath = (issue: Issue): string => issue.path.map((segment, i) => (KEYED_BY_PROVIDER.has(String(issue.path[i - 1])) ? '*' : String(segment))).join('.');

const invalidOutput = (issues: Issue[]): AppError =>
  new AppError(
    502,
    'AI_OUTPUT_INVALID',
    'The AI provider returned output that failed validation',
    issues.slice(0, MAX_DETAILS).map((i) => ({ path: issuePath(i), message: issueMessage(i) })),
  );

const withPrefix = (text: string, label: 'MOCK' | 'LIVE'): string => (text.startsWith(PREFIX[label]) || text.startsWith(label) ? text : `${PREFIX[label]}${text}`);

/** Sorted keys, so the same proposal always hashes to the same id. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const proposalId = (collectionId: string, withoutId: unknown): string =>
  `ai_${createHash('sha256').update(`${collectionId}\u0000${canonicalJson(withoutId)}`).digest('hex').slice(0, 16)}`;

/** Returns the first failing rule as a visible reason, or the accepted proposal. */
function checkProposal(raw: unknown, ctx: ProposalContext): { ok: true; proposal: AiProposedTest } | { ok: false; reason: string } {
  const fail = (reason: string) => ({ ok: false as const, reason: contextText(reason, AI_MAX_REJECTED_REASON) });
  const base = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const candidate = {
    ...base,
    id: 'ai_pending',
    requiresReview: true,
    rationale: typeof base['rationale'] === 'string' ? withPrefix(base['rationale'], ctx.label) : base['rationale'],
  };
  const parsed = TestCaseSchema.safeParse(candidate);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return fail(`Not a valid TestCase: ${first === undefined ? 'invalid' : `${issuePath(first)}: ${issueMessage(first)}`}`);
  }
  const withoutId = Object.fromEntries(Object.entries(parsed.data).filter(([key]) => key !== 'id'));
  const tc = { ...parsed.data, id: proposalId(ctx.collection.id, withoutId) };
  if (tc.operationId !== ctx.operation.id || tc.request.operationId !== ctx.operation.id) return fail('Proposal targets a different operation');
  if (tc.request.environmentId !== ctx.environmentId) return fail('Proposal targets a different environment');
  if (tc.request.credentialRef !== undefined) return fail('Proposals may not reference credentials');
  if (Object.keys(tc.request.headers).length > 0) return fail('Proposals may not set headers');
  if (tc.assertions.length === 0) return fail('Proposal has no assertions');
  try {
    checkRequestShape({ collection: ctx.collection, operation: ctx.operation, request: tc.request });
  } catch (error) {
    if (error instanceof AppError) return fail(`Request refused by policy: ${error.message}`);
    throw error;
  }
  const final = AiProposedTestSchema.safeParse(tc);
  if (!final.success) {
    const first = final.error.issues[0];
    return fail(`Not a valid AI proposal: ${first === undefined ? 'invalid' : `${issuePath(first)}: ${issueMessage(first)}`}`);
  }
  return { ok: true, proposal: final.data };
}

/**
 * Provider output is untrusted. The envelope is validated first (a failure is a 502, never truncated);
 * each proposal is then checked in order and the first failing rule is its visible reason.
 */
export function validateProviderOutput(raw: unknown, ctx: ProposalContext): ValidatedOutput {
  const prefix = PREFIX[ctx.label];
  const envelope = z
    .object({
      summary: z.string().max(AI_MAX_SUMMARY_LENGTH - prefix.length),
      suggestions: z.array(z.string().max(AI_MAX_SUGGESTION_LENGTH)).max(AI_MAX_SUGGESTIONS),
      proposedTests: z.array(z.unknown()).max(AI_MAX_PROPOSALS).optional(),
    })
    .strict()
    .safeParse(raw);
  if (!envelope.success) throw invalidOutput(envelope.error.issues);
  const { summary, suggestions, proposedTests = [] } = envelope.data;

  const accepted: AiProposedTest[] = [];
  const rejected: AiRejectedProposal[] = [];
  const seen = new Set<string>();
  proposedTests.forEach((item, index) => {
    if (ctx.action === 'failure-analysis') {
      rejected.push({ index, reason: 'Failure analysis cannot propose tests' });
      return;
    }
    const checked = checkProposal(item, ctx);
    if (!checked.ok) rejected.push({ index, reason: checked.reason });
    else if (seen.has(checked.proposal.id)) rejected.push({ index, reason: 'Duplicate of an earlier proposal' });
    else {
      seen.add(checked.proposal.id);
      accepted.push(checked.proposal);
    }
  });
  return { summary: withPrefix(summary, ctx.label), suggestions, proposedTests: accepted, rejected };
}
