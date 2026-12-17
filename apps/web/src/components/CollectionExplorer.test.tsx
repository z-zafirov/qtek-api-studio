import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { OperationAuthCheck } from '@studio/contracts';
import { CollectionExplorer } from './CollectionExplorer.js';
import { fixtureCollection, getStation, listSessions } from './fixtures.js';
import { OperationAuthBadges } from './OperationAuthBadges.js';

const noop = (): void => undefined;

describe('CollectionExplorer', () => {
  it('renders the empty state', () => {
    expect(renderToStaticMarkup(<CollectionExplorer filter="" onFilterChange={noop} onSelect={noop} />)).toContain('No collection imported yet');
  });
  it('renders tag groups, method badges and paths, and marks the selection', () => {
    const html = renderToStaticMarkup(
      <CollectionExplorer collection={fixtureCollection} selectedOperationId="getStation" filter="" onFilterChange={noop} onSelect={noop} />,
    );
    expect(html).toContain('stations');
    expect(html).toContain('default');
    expect(html).toContain('<span class="method-badge get">GET</span>');
    expect(html).toContain('/fallback/v1/stations/{stationId}');
    expect(html).toMatch(/class="operation selected"[^>]*aria-pressed="true"/);
    expect(html.match(/operation selected/g)).toHaveLength(1);
  });
  it('applies the filter', () => {
    const html = renderToStaticMarkup(<CollectionExplorer collection={fixtureCollection} filter="sessions" onFilterChange={noop} onSelect={noop} />);
    expect(html).toContain('/fallback/v1/sessions');
    expect(html).not.toContain('{stationId}');
  });
  it('lists imported collections with their details and marks the open one', () => {
    const summary = (id: string, title: string) => ({
      id,
      title,
      version: '2',
      openapiVersion: '3.0.3',
      operationCount: 4,
      provenance: fixtureCollection.provenance,
    });
    const html = renderToStaticMarkup(
      <CollectionExplorer
        collections={[summary(fixtureCollection.id, 'First API'), summary('other', 'Second API')]}
        collection={fixtureCollection}
        filter=""
        onFilterChange={noop}
        onSelect={noop}
        onOpen={noop}
      />,
    );
    expect(html).toContain('First API');
    expect(html).toContain('Second API');
    expect(html).toContain('4 operations');
    expect(html.match(/class="collection selected"/g)).toHaveLength(1);
  });
  it('shows the open title once, a full-width filter, tag counts and a no-match line', () => {
    const summary = { id: fixtureCollection.id, title: fixtureCollection.title, version: '1', openapiVersion: '3.0.3', operationCount: 2, provenance: fixtureCollection.provenance };
    const html = renderToStaticMarkup(<CollectionExplorer collections={[summary]} collection={fixtureCollection} filter="" onFilterChange={noop} onSelect={noop} />);
    expect(html).not.toContain('class="collection-name"');
    expect(html.match(/>FALLBACK Charge-like</g)).toHaveLength(1);
    expect(html).toContain('class="search"');
    expect(html).toContain('placeholder="Filter operations"');
    expect(html).toContain('<summary>stations (1)</summary>');
    expect(renderToStaticMarkup(<CollectionExplorer collection={fixtureCollection} filter="zzz" onFilterChange={noop} onSelect={noop} />)).toContain('No operations match');
  });
});

describe('OperationAuthBadges', () => {
  const check = (over: Partial<OperationAuthCheck> = {}): OperationAuthCheck => ({
    operationId: 'listSessions',
    method: 'GET',
    path: '/s',
    requiresAuth: true,
    authOptional: false,
    stateChanging: false,
    schemes: ['bearer'],
    credentialRef: 'p',
    authIntent: 'configured',
    hasProfile: true,
    authenticated: true,
    authorized: true,
    needsConfirmation: false,
    blocked: [],
    ...over,
  });
  const render = (operation = listSessions, c?: OperationAuthCheck, compact = false): string =>
    renderToStaticMarkup(<OperationAuthBadges operation={operation} {...(c === undefined ? {} : { check: c })} compact={compact} />);

  it('operation badges: requires auth / optional / public / authorized / blocked reason / needs confirmation', () => {
    expect(render()).toContain('Requires auth');
    expect(render({ ...listSessions, requiresAuth: true, authOptional: true })).toContain('Optional auth');
    expect(render(getStation)).toContain('Public');
    const ok = render(listSessions, check());
    for (const label of ['Has profile', 'Authenticated', 'Authorized']) expect(ok).toContain(label);
    const blocked = render(listSessions, check({ authorized: false, blocked: [{ reason: 'no-authorization-rule', message: 'No rule' }, { reason: 'not-authenticated', message: 'Sign in' }] }));
    expect(blocked).toContain('Blocked: No rule');
    expect(blocked).toContain('title="No rule; Sign in"');
    expect(blocked).not.toContain('Authorized');
    const confirm = render(listSessions, check({ blocked: [{ reason: 'confirmation-required', message: 'Confirm it' }] }));
    expect(confirm).toContain('Needs confirmation');
    expect(confirm).not.toContain('Blocked');
  });
  it('compact form uses aria-labels', () => {
    const html = render(listSessions, check(), true);
    expect(html).toContain('aria-label="Requires auth"');
    expect(html).toContain('aria-label="Authenticated"');
  });
});

describe('CollectionExplorer bulk selection', () => {
  const props = { collection: fixtureCollection, filter: '', onFilterChange: noop, onSelect: noop };
  it('select-all covers operations hidden by filter', () => {
    const html = renderToStaticMarkup(<CollectionExplorer {...props} filter="sessions" selectedOperationIds={[]} methodFilter={[]} pruned={0} />);
    expect(html).toContain('Select visible (1)');
    expect(html).toContain('0 of 2 operations selected');
    expect(html).toContain('aria-label="Select all operations"');
  });
  it('group checkbox is mixed when part selected', () => {
    const html = renderToStaticMarkup(<CollectionExplorer {...props} selectedOperationIds={['getStation']} methodFilter={[]} pruned={0} />);
    expect(html).toMatch(/aria-label="Select all in stations"[^>]*data-state="all"/);
    expect(html).toMatch(/aria-label="Select all operations"[^>]*data-state="some"/);
    expect(html).toContain('aria-label="Select GET /fallback/v1/stations/{stationId} for bulk actions"');
  });
  it('group checkbox covers hidden group members and is mixed when the filter hides an unselected one', () => {
    const tagged = { ...fixtureCollection, operations: fixtureCollection.operations.map((o) => (o.id === 'listSessions' ? { ...o, tags: ['stations'] } : o)) };
    const html = renderToStaticMarkup(<CollectionExplorer {...props} collection={tagged} filter="sessions" selectedOperationIds={['listSessions']} methodFilter={[]} pruned={0} />);
    expect(html).toMatch(/aria-label="Select all in stations"[^>]*data-state="some"/);
  });
  it('selected count text', () => {
    expect(renderToStaticMarkup(<CollectionExplorer {...props} selectedOperationIds={['getStation', 'listSessions']} methodFilter={[]} pruned={0} />)).toContain('2 of 2 operations selected');
  });
  it('active operation button still calls onSelect and is distinct from the checkbox', () => {
    const html = renderToStaticMarkup(<CollectionExplorer {...props} selectedOperationId="getStation" selectedOperationIds={['listSessions']} methodFilter={[]} pruned={0} />);
    expect(html.match(/class="operation selected"/g)).toHaveLength(1);
    expect(html).toContain('Active');
    expect(html).toMatch(/aria-label="Select GET \/fallback\/v1\/sessions for bulk actions"[^>]*checked/);
  });
  it('method chips use aria-pressed and the pruned notice shows', () => {
    const html = renderToStaticMarkup(<CollectionExplorer {...props} selectedOperationIds={[]} methodFilter={['GET']} pruned={3} />);
    expect(html).toMatch(/aria-pressed="true"[^>]*>GET</);
    expect(html).toContain('Removed 3 operations that no longer exist');
  });
});
