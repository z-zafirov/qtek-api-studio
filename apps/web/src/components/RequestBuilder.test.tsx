import type { EnvironmentSummary } from '@studio/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { draftFromOperation } from '../state/studio-state.js';
import { getStation, listSessions } from './fixtures.js';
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
  onSend: noop,
  ...over,
});

describe('RequestBuilder', () => {
  it('shows a hint when nothing is selected', () => {
    const { environments: e, credentials: c, sending, onDraftChange, onParamChange, onSend } = props();
    const bare = { environments: e, credentials: c, sending, onDraftChange, onParamChange, onSend };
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
});
