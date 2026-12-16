import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CollectionExplorer } from './CollectionExplorer.js';
import { fixtureCollection } from './fixtures.js';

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
