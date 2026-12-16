import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CaseEligibility, PreflightResponse } from '@studio/contracts';
import { caseEligibility, preflightResponse, storedCase } from './fixtures.js';
import { PreflightDialogView, type PreflightDialogViewProps } from './PreflightDialog.js';
import type { PreflightState } from '../state/suite-state.js';

const ids = Array.from({ length: 45 }, (_, i) => `tcr_${i.toString(16).padStart(16, '0')}`);
const ok = storedCase({ id: ids[0] ?? '' });
const post = storedCase({ id: ids[1] ?? '' });
const blocked = storedCase({ id: ids[2] ?? '' });
const postElig = caseEligibility(post, { method: 'POST', path: '/fallback/v1/test-resources/{resourceId}', stateChanging: true, needsConfirmation: true, credentialRef: 'fallback-basic' });
const blockedElig = caseEligibility(blocked, { executable: false, buckets: ['auth-blocked'], reasons: [{ reason: 'credential-missing', message: 'No credential selected' }], name: 'Blocked case' });
const cases: CaseEligibility[] = [caseEligibility(ok), postElig, blockedElig];

const ready = (response: PreflightResponse, over: Partial<Extract<PreflightState, { kind: 'ready' }>> = {}): PreflightState => ({ kind: 'ready', token: 1, source: 'selected', response, confirmed: [], nextBatch: 0, ...over });
const base = preflightResponse(cases, 3);
const response: PreflightResponse = {
  ...base,
  summary: { ...base.summary, protectedOps: 2, stateChangingOps: 1, stateChangingCases: 1, missingCredentials: ['fallback-bearer'], missingApprovals: 1, unresolvedPrecondition: 4, invalid: 5, stale: 6 },
  limits: { ...base.limits, runTimeoutMs: 60000 },
  warnings: ['Credential ref fallback-bearer has no token'],
};

const render = (preflight: PreflightState, over: Partial<PreflightDialogViewProps> = {}): string =>
  renderToStaticMarkup(
    <PreflightDialogView
      preflight={preflight}
      running={false}
      onToggleConfirm={() => undefined}
      onConfirmAll={() => undefined}
      onRun={() => undefined}
      onClose={() => undefined}
      {...over}
    />,
  );

describe('PreflightDialog', () => {
  it('shows environment, selected, eligible, blocked, protected, state-changing, missing credentials, approvals, unresolved, limits', () => {
    const html = render(ready(response), { authStatus: { profileId: 'fallback-basic', label: 'Fallback basic', kind: 'static-basic', scheme: 'basic', environmentId: 'charge-fallback', origin: null, verification: null, state: 'authenticated', tokenAvailable: true, expiresAt: '2030-01-01T00:00:00.000Z', configErrors: [] } as never });
    expect(html).toContain('Charge fallback');
    expect(html).toContain('FALLBACK');
    expect(html).toContain('Allowed methods: GET');
    expect(html).toContain('Selected: 3');
    expect(html).toContain('Eligible: 2');
    expect(html).toContain('Blocked: 1');
    expect(html).toContain('Protected operations: 2');
    expect(html).toContain('State-changing operations: 1');
    expect(html).toContain('State-changing cases: 1');
    expect(html).toContain('Missing credentials: fallback-bearer');
    expect(html).toContain('Missing approvals: 1');
    expect(html).toContain('Unresolved data: 4');
    expect(html).toContain('Invalid: 5');
    expect(html).toContain('Stale: 6');
    expect(html).toContain('max 20 cases per run · 60 s per run · sequential · no retries · 20 stored runs');
    expect(html).toContain('Credential ref fallback-bearer has no token');
    expect(html).toContain('Fallback basic');
    expect(html).toContain('token available');
  });
  it('lists every blocked case in a collapsible table with its reasons', () => {
    const html = render(ready(response));
    expect(html).toMatch(/<details[^>]*>/);
    expect(html).toContain('Blocked case');
    expect(html).toContain('No credential selected');
  });
  it('over-limit shows exact count and limit and batch sizes', () => {
    const many = ids.map((id) => caseEligibility(storedCase({ id })));
    const refs = many.map((m) => m.ref);
    const over: PreflightResponse = {
      ...preflightResponse(many, 45),
      batchPlan: { required: true, batchSize: 20, batches: [refs.slice(0, 20), refs.slice(20, 40), refs.slice(40)], message: '45 eligible cases exceed the run limit of 20; run 3 batches of at most 20, one at a time' },
    };
    const html = render(ready(over));
    expect(html).toContain('45 eligible cases exceed the run limit of 20; run 3 batches of at most 20, one at a time');
    expect(html).toContain('Batch 1: 20 cases');
    expect(html).toContain('Batch 3: 5 cases');
    expect(html).toContain('Run batch 1 of 3 (20 cases)');
    expect(render(ready(over, { nextBatch: 1 }))).toContain('Run batch 2 of 3 (20 cases)');
    expect(render(ready(over, { nextBatch: 1 }))).toContain('Batch 2 of 3 ready');
  });
  it('state-changing cases listed with method, operation, resource; unchecked by default', () => {
    const html = render(ready(response), { environmentId: 'charge-fallback', profileId: 'fallback-basic' });
    expect(html).toContain('tone-danger');
    expect(html).toContain('POST');
    expect(html).toContain('getStation');
    expect(html).toContain('/fallback/v1/test-resources/{resourceId}');
    expect(html).toContain('fallback-basic');
    expect(html).toContain('Confirm all 1 state-changing requests');
    expect(html).not.toContain('checked=""');
    expect(render(ready(response, { confirmed: [`${postElig.ref.id}@${postElig.ref.revision}`] }))).toContain('checked=""');
  });
  it('no state-changing section without confirmationRequired', () => {
    expect(render(ready(preflightResponse([caseEligibility(ok)], 1)))).not.toContain('state-changing requests');
  });
  it('confirmation note says server rechecks', () => {
    expect(render(ready(response))).toContain('Confirmation does not override server policy: the server rechecks authorization before each request.');
  });
  it('Run disabled when nothing eligible, blocked list still shown', () => {
    const none = preflightResponse([blockedElig], 1);
    const html = render(ready(none));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Run 0 eligible cases<\/button>/);
    expect(html).toContain('Nothing to run: all selected cases are blocked (see list)');
    expect(html).toContain('Blocked case');
  });
  it('enabled run button labels the count', () => {
    expect(render(ready(response))).toMatch(/<button(?![^>]*disabled)[^>]*>Run 2 eligible cases<\/button>/);
    expect(render(ready(response), { running: true })).toMatch(/<button[^>]*disabled=""[^>]*>Run 2 eligible cases<\/button>/);
  });
  it('loading and error states', () => {
    expect(render({ kind: 'loading', token: 1, source: 'selected' })).toContain('Checking eligibility');
    expect(render({ kind: 'error', error: { code: 'X', message: 'boom' } })).toContain('boom');
  });
});
