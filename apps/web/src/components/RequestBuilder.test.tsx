import type { EnvironmentSummary } from '@studio/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { draftFromOperation } from '../state/studio-state.js';
import { getStation, listSessions, param } from './fixtures.js';
import { RequestBuilder, type RequestBuilderProps } from './RequestBuilder.js';

const noop = (): void => undefined;
const environments: EnvironmentSummary[] = [
  { id: 'charge-fallback', label: 'Fallback', status: 'enabled', verification: 'synthetic-fallback', mode: 'offline', allowedMethods: ['GET'] },
  { id: 'qacraft-charge', label: 'Charge UNVERIFIED', status: 'disabled', verification: 'unverified', mode: 'live', allowedMethods: ['GET'] },
];
const props = (over: Partial<RequestBuilderProps> = {}): RequestBuilderProps => ({
  operation: getStation,
  draft: draftFromOperation(getStation, 'charge-fallback'),
  environments,
  credentials: [],
  sending: false,
  onDraftChange: noop,
  onParamChange: noop,
  onRequestTabChange: noop,
  onSend: noop,
  ...over,
});

describe('RequestBuilder', () => {
  it('shows a hint when nothing is selected', () => {
    const bare: RequestBuilderProps = props();
    delete bare.operation;
    delete bare.draft;
    expect(renderToStaticMarkup(<RequestBuilder {...bare} />)).toContain('Select an operation');
  });
  it('shows required markers, the prefilled example and only enabled environments', () => {
    const html = renderToStaticMarkup(<RequestBuilder {...props()} />);
    expect(html).toContain('required');
    expect(html).toContain('value="fallback-station-001"');
    expect(html).toContain('Station identifier');
    expect(html).toContain('Fallback');
    expect(html).not.toContain('Charge UNVERIFIED');
    expect(html).toContain('OFFLINE (synthetic FALLBACK)');
  });
  it('shows the credential empty state and the authentication notice', () => {
    const html = renderToStaticMarkup(<RequestBuilder {...props({ operation: listSessions, draft: draftFromOperation(listSessions, 'charge-fallback') })} />);
    expect(html).toContain('No server-side credentials configured');
    expect(html).toContain('Authentication required: HTTPBearer');
  });
  it('disables Send and lists the missing parameters', () => {
    const draft = { ...draftFromOperation(getStation, 'charge-fallback'), pathParams: { stationId: '' } };
    const html = renderToStaticMarkup(<RequestBuilder {...props({ draft })} />);
    expect(html).toContain('Missing required: stationId');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send<\/button>/);
    expect(renderToStaticMarkup(<RequestBuilder {...props()} />)).not.toMatch(/disabled=""[^>]*>Send</);
  });

  const withSchema = (schema: unknown): RequestBuilderProps => {
    const operation = { ...getStation, parameters: [param('page', 'query', { schema })] };
    return props({ operation, draft: draftFromOperation(operation, 'charge-fallback') });
  };
  it('links every parameter input to its label and description', () => {
    const html = renderToStaticMarkup(<RequestBuilder {...props()} />);
    const id = html.match(/<input id="([^"]+)"/)?.[1] ?? '';
    const described = html.match(/aria-describedby="([^"]+)"/)?.[1] ?? '';
    expect(html).toContain(`for="${id}"`);
    expect(html).toContain(`id="${described}"`);
  });
  it('never constrains values, and shows enum and default as hints', () => {
    const bounded = renderToStaticMarkup(<RequestBuilder {...withSchema({ type: 'integer', minimum: 1, maximum: 5, default: 2 })} />);
    expect(bounded).not.toMatch(/type="number"| min=| max=|pattern=/);
    expect(bounded).toContain('Default: 2');
    const enumerated = renderToStaticMarkup(<RequestBuilder {...withSchema({ type: 'string', enum: ['a', 'b'] })} />);
    expect(enumerated).toContain('<datalist');
    expect(enumerated).toContain('<option value="b"');
    expect(enumerated).toContain('Enum: a | b');
  });
  it('has five tabs and hides the inactive panels', () => {
    const html = renderToStaticMarkup(<RequestBuilder {...props({ requestTab: 'auth' })} />);
    expect(html.match(/role="tab"/g)).toHaveLength(5);
    expect(html.match(/role="tabpanel"/g)).toHaveLength(5);
    expect(html.match(/hidden=""/g)).toHaveLength(4);
    expect(html).toContain('This operation declares no authentication.');
  });
  it('labels the Environment and Credential selects', () => {
    const html = renderToStaticMarkup(<RequestBuilder {...props()} />);
    expect(html).toContain('<label for="request-environment">Environment</label><select id="request-environment"');
    expect(html).toContain('<label for="request-credential">Credential</label><select id="request-credential"');
  });
});
