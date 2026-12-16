import type { ApiOperation, TestCaseIssue } from '@studio/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { emptyFormFor, formFromStored, type CaseFormState } from '../state/case-form.js';
import { fixtureCollection, getStation, param, storedCase } from './fixtures.js';
import { TestCaseForm, MATERIAL_CHANGE_WARNING, type TestCaseFormProps } from './TestCaseForm.js';
import { AssertionEditor, EMPTY_ASSERTIONS_NOTICE } from './AssertionEditor.js';

const noop = (): void => undefined;
const station: ApiOperation = {
  ...getStation,
  parameters: [param('stationId', 'path', { required: true, example: 's1' }), param('limit', 'query', { schema: { type: 'integer', enum: [1, 2], default: 1 } })],
  responses: { '200': { statusCode: '200', content: { 'application/json': { schema: { type: 'object' } } } } },
};
const collection = { ...fixtureCollection, operations: [station, ...fixtureCollection.operations.slice(1)] };
const create = (): CaseFormState => {
  const values = emptyFormFor(station, 'charge-fallback', '');
  return { mode: 'create', initial: values, values, fieldErrors: {}, issues: [], saving: false };
};
const edit = (over: Parameters<typeof storedCase>[0] = { id: 'tcr_000000000000000a' }, patch: Partial<CaseFormState> = {}): CaseFormState => {
  const c = storedCase(over);
  const values = formFromStored(c, station);
  return { mode: 'edit', caseId: c.id, revision: c.revision, reviewStatus: c.reviewStatus, origin: 'generated', hasGeneratedBaseline: c.hasGeneratedBaseline, storedValid: true, initial: values, values, fieldErrors: {}, issues: [], saving: false, ...patch };
};
const props = (form: CaseFormState): TestCaseFormProps => ({
  form,
  collection,
  profiles: [{ id: 'fallback-token', label: 'Fallback', kind: 'token-acquisition', scheme: 'bearer', environmentId: 'charge-fallback' }],
  onChange: noop,
  onValidate: noop,
  onSave: noop,
  onCancel: noop,
  onApprove: noop,
  onReset: noop,
  onDuplicate: noop,
  onDelete: noop,
  onReload: noop,
});
const render = (form: CaseFormState): string => renderToStaticMarkup(<TestCaseForm {...props(form)} />);

describe('TestCaseForm', () => {
  it('same form for create and edit: seven sections', () => {
    for (const form of [create(), edit()]) {
      const html = render(form);
      for (const title of ['General', 'Request params', 'Headers', 'Authentication', 'Body', 'Assertions', 'Review &amp; prerequisites']) expect(html).toContain(`>${title}</h3>`);
      expect(html.match(/<h3 /g)).toHaveLength(7);
      expect(html).toContain('>Check</button>');
      expect(html).toContain('>Save</button>');
      expect(html).toContain('No secret is stored in a test case');
    }
    expect(render(create())).not.toContain('>Approve</button>');
    expect(render(edit())).toContain('>Duplicate</button>');
    expect(render(edit())).toContain('>Delete</button>');
  });
  it('view mode is read-only and offers no save', () => {
    const html = render({ ...edit(), mode: 'view' });
    expect(html).not.toContain('>Save</button>');
    expect(html).not.toContain('Add assertion');
    expect(html).toContain('readOnly=""');
  });
  it('Add, edit and remove an assertion updates rows', () => {
    expect(renderToStaticMarkup(<AssertionEditor rows={[{ kind: 'status', expected: '200' }]} operation={station} errors={{}} readOnly={false} onChange={noop} />)).toContain('Remove assertion 1');
    const html = renderToStaticMarkup(<AssertionEditor rows={[{ kind: 'json-equals', path: '/a', expected: '1' }, { kind: 'schema', source: 'response-schema', status: '200' }]} operation={station} errors={{ 'assertions.0.expected': 'Expected value is not valid JSON' }} readOnly={false} onChange={noop} />);
    expect(html).toContain('Assertion 1 JSON pointer');
    expect(html).toContain('Expected value is not valid JSON');
    expect(html).toContain('Response 200');
    expect(html).toContain('Add assertion');
  });
  it('empty assertions notice and Approve disabled', () => {
    const html = render(edit({ id: 'tcr_000000000000000a', assertions: [], reviewStatus: 'review-required' }));
    expect(html).toContain(EMPTY_ASSERTIONS_NOTICE);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Add at least one assertion first"[^>]*>Approve<\/button>/);
    expect(render(edit({ id: 'tcr_000000000000000a', reviewStatus: 'review-required' }))).not.toMatch(/disabled=""[^>]*>Approve/);
  });
  it('issues grouped by class', () => {
    const issues: TestCaseIssue[] = [
      { severity: 'error', code: 'missing-required', path: 'request.queryParams.x', message: 'x is required' },
      { severity: 'intentional-invalid', code: 'violates-constraint', path: 'request.queryParams.limit', message: 'out of range' },
      { severity: 'prerequisite', code: 'unresolved-variable', path: 'request.pathParams.stationId', message: 'needs {{id}}' },
    ];
    const html = render({ ...edit(), issues });
    expect(html).toContain('Must fix before saving');
    expect(html).toContain('Intentional invalid input (allowed)');
    expect(html).toContain('Prerequisites missing — saved as draft, cannot run');
    expect(html).toContain('x is required');
  });
  it('a header refused by name shows on its row, case-insensitively, and not in the generic list', () => {
    const form = edit();
    const html = render({ ...form, values: { ...form.values, headers: [{ name: 'authorization', value: 'x' }] }, fieldErrors: { 'request.headers.Authorization': 'Authorization is not allowed here' } });
    expect(html).toContain('id="err-request.headers.0"');
    expect(html).toContain('Authorization is not allowed here');
    expect(html).not.toContain('Other errors');
  });
  it('material change warning on approved case', () => {
    const form = edit({ id: 'tcr_000000000000000a', reviewStatus: 'approved' });
    expect(render(form)).not.toContain(MATERIAL_CHANGE_WARNING);
    expect(render({ ...form, values: { ...form.values, queryParams: { limit: '9' } } })).toContain(MATERIAL_CHANGE_WARNING);
    expect(render({ ...form, values: { ...form.values, name: 'renamed' } })).not.toContain(MATERIAL_CHANGE_WARNING);
  });
  it('Reset shown only with generated baseline', () => {
    expect(render(edit({ id: 'tcr_000000000000000a', hasGeneratedBaseline: true }))).toContain('Reset to generated version');
    expect(render(edit({ id: 'tcr_000000000000000a', hasGeneratedBaseline: false, origin: 'manual' }))).not.toContain('Reset to generated version');
  });
  it('auth radios: credential select disabled for none and synthetic', () => {
    const f = (authIntent: 'configured' | 'none' | 'synthetic-invalid'): string => render({ ...create(), values: { ...create().values, authIntent } });
    expect(f('configured')).toMatch(/<select id="f-credential"[^>]*>/);
    expect(f('configured')).not.toMatch(/<select id="f-credential"[^>]*disabled/);
    expect(f('none')).toMatch(/<select id="f-credential"[^>]*disabled/);
    expect(f('synthetic-invalid')).toMatch(/<select id="f-credential"[^>]*disabled/);
    expect(f('none')).toContain('Approved synthetic invalid credential');
  });
  it('no password input and no free-text schema/code field', () => {
    const html = render(edit());
    expect(html).not.toContain('type="password"');
    expect(html.toLowerCase()).not.toMatch(/aria-label="[^"]*(schema|script|code|expression)[^"]*"/);
    expect(html).not.toMatch(/id="f-(schema|code|script|expression)/);
  });
  it('conflict message keeps values', () => {
    const form = edit();
    const html = render({ ...form, values: { ...form.values, name: 'My typed name' }, error: { code: 'REVISION_CONFLICT', message: 'changed' } });
    expect(html).toContain('This case changed on the server. Reload it to continue; your input is kept until you close the form.');
    expect(html).toContain('>Reload</button>');
    expect(html).toContain('My typed name');
  });
  it('field errors render inline with aria-describedby; unknown paths go to a list', () => {
    const base = create();
    const html = render({ ...base, fieldErrors: { name: 'A name is required', 'request.queryParams.limit': 'out of range', 'weird.path': 'odd' } });
    expect(html).toContain('id="err-name"');
    expect(html).toContain('aria-describedby="err-name"');
    expect(html).toContain('id="err-request.queryParams.limit"');
    expect(html).toContain('weird.path: odd');
  });
});
