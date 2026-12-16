import type {
  ApiOperation,
  Assertion,
  AuthIntent,
  Precondition,
  ReviewStatus,
  StoredTestCase,
  TestCaseDraft,
  TestCaseIssue,
  TestCaseUpdateRequest,
  TestCategory,
} from '@studio/contracts';
import type { ClientError } from '../api/studio-client.js';
import { draftFromOperation } from './studio-state.js';
import type { CaseOriginView } from './suite-state.js';

export type AssertionFormRow =
  | { kind: 'status'; expected: string }
  | { kind: 'json-exists'; path: string }
  | { kind: 'json-equals'; path: string; expected: string }
  | { kind: 'schema'; source: 'response-schema'; status: string };

export interface CaseFormValues {
  name: string;
  description: string;
  notes: string;
  category: TestCategory;
  operationId: string;
  environmentId: string;
  pathParams: Record<string, string>;
  queryParams: Record<string, string>;
  headers: { name: string; value: string }[];
  /** JSON text; '' means no body. */
  body: string;
  authIntent: AuthIntent;
  /** '' means none. */
  credentialRef: string;
  preconditions: Precondition[];
  assertions: AssertionFormRow[];
}

export interface CaseFormState {
  mode: 'create' | 'edit' | 'view';
  caseId?: string;
  revision?: number;
  reviewStatus?: ReviewStatus;
  origin?: CaseOriginView;
  hasGeneratedBaseline?: boolean;
  /** The stored case's own validation, for the approve gate. */
  storedValid?: boolean;
  initial: CaseFormValues;
  values: CaseFormValues;
  /** Key = form path, e.g. 'name', 'request.queryParams.limit', 'assertions.1.expected'. */
  fieldErrors: Record<string, string>;
  /** Last validate or save result. */
  issues: TestCaseIssue[];
  saving: boolean;
  error?: ClientError;
}

/** Keys whose change resets an approval; the same list as the server's material keys. */
const MATERIAL_KEYS = ['operationId', 'request', 'authIntent', 'preconditions', 'assertions'] as const;

const JSON_MEDIA = /json/i;

/** The documented JSON response schema of one status: the only source a schema assertion may use. */
export function responseSchemaOf(operation: ApiOperation | undefined, status: string): unknown {
  const media = Object.entries(operation?.responses[status]?.content ?? {}).find(([type]) => JSON_MEDIA.test(type));
  return media?.[1].schema;
}

/** Statuses of the operation whose documented response carries a JSON schema. */
export function schemaStatuses(operation: ApiOperation | undefined): string[] {
  return Object.keys(operation?.responses ?? {}).filter((s) => responseSchemaOf(operation, s) !== undefined);
}

const jsonText = (v: unknown): string => (v === undefined ? '' : JSON.stringify(v, null, 2));

/** Spec examples and defaults only; nothing is invented. */
export function emptyFormFor(operation: ApiOperation, environmentId: string, credentialRef: string): CaseFormValues {
  const draft = draftFromOperation(operation, environmentId);
  const authIntent: AuthIntent = operation.requiresAuth ? 'configured' : 'none';
  const success = Object.keys(operation.responses).filter((s) => /^2\d\d$/.test(s));
  const only = success.length === 1 ? Number(success[0]) : undefined;
  return {
    name: '',
    description: '',
    notes: '',
    category: 'positive',
    operationId: operation.id,
    environmentId,
    pathParams: draft.pathParams,
    queryParams: draft.queryParams,
    headers: Object.entries(draft.headers).map(([name, value]) => ({ name, value })),
    body: draft.body,
    authIntent,
    credentialRef: authIntent === 'configured' ? credentialRef : '',
    preconditions: [],
    assertions: only === undefined ? [] : [{ kind: 'status', expected: String(only) }],
  };
}

function rowFromAssertion(a: Assertion, operation: ApiOperation | undefined): AssertionFormRow {
  switch (a.type) {
    case 'status':
      return { kind: 'status', expected: String(a.expected) };
    case 'json-exists':
      return { kind: 'json-exists', path: a.path };
    case 'json-equals':
      return { kind: 'json-equals', path: a.path, expected: JSON.stringify(a.expected) ?? '' };
    case 'schema': {
      const wanted = JSON.stringify(a.schema);
      const status = schemaStatuses(operation).find((s) => JSON.stringify(responseSchemaOf(operation, s)) === wanted);
      return { kind: 'schema', source: 'response-schema', status: status ?? '' };
    }
  }
}

export function formFromStored(c: StoredTestCase, operation?: ApiOperation): CaseFormValues {
  return {
    name: c.name,
    description: c.description,
    notes: c.notes,
    category: c.category,
    operationId: c.operationId,
    environmentId: c.request.environmentId,
    pathParams: { ...c.request.pathParams },
    queryParams: { ...c.request.queryParams },
    headers: Object.entries(c.request.headers).map(([name, value]) => ({ name, value })),
    body: jsonText(c.request.body),
    authIntent: c.authIntent,
    credentialRef: c.request.credentialRef ?? '',
    preconditions: c.preconditions.map((p) => ({ ...p })),
    assertions: c.assertions.map((a) => rowFromAssertion(a, operation)),
  };
}

const compact = (bag: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(bag).filter(([, v]) => v.trim() !== ''));

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** Client checks catch only what the browser can see; the server stays the authority for every other class. */
export function toDraft(
  collectionId: string,
  v: CaseFormValues,
  operation?: ApiOperation,
): { ok: true; draft: TestCaseDraft } | { ok: false; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  if (v.name.trim() === '') fieldErrors['name'] = 'A name is required';
  let body: unknown;
  if (v.body.trim() !== '') {
    const parsed = parseJson(v.body);
    if (parsed.ok) body = parsed.value;
    else fieldErrors['request.body'] = 'Body is not valid JSON';
  }
  const seen = new Set<string>();
  v.headers.forEach((h, i) => {
    const key = h.name.trim().toLowerCase();
    if (key === '') return;
    if (seen.has(key)) fieldErrors[`request.headers.${i}`] = `Header ${h.name.trim()} appears twice`;
    seen.add(key);
  });
  const assertions: Assertion[] = [];
  v.assertions.forEach((row, i) => {
    switch (row.kind) {
      case 'status': {
        const n = Number(row.expected);
        if (row.expected.trim() === '' || !Number.isInteger(n)) fieldErrors[`assertions.${i}.expected`] = 'Status must be an integer';
        else assertions.push({ type: 'status', expected: n });
        break;
      }
      case 'json-exists':
        assertions.push({ type: 'json-exists', path: row.path });
        break;
      case 'json-equals': {
        const parsed = parseJson(row.expected);
        if (parsed.ok) assertions.push({ type: 'json-equals', path: row.path, expected: parsed.value });
        else fieldErrors[`assertions.${i}.expected`] = 'Expected value is not valid JSON';
        break;
      }
      case 'schema': {
        const schema = responseSchemaOf(operation, row.status);
        if (schema === undefined) fieldErrors[`assertions.${i}.status`] = 'Pick a documented response that has a JSON schema';
        else assertions.push({ type: 'schema', schema });
        break;
      }
    }
  });
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  const headers = Object.fromEntries(v.headers.filter((h) => h.name.trim() !== '' && h.value.trim() !== '').map((h) => [h.name.trim(), h.value]));
  return {
    ok: true,
    draft: {
      collectionId,
      operationId: v.operationId,
      category: v.category,
      name: v.name.trim(),
      description: v.description,
      notes: v.notes,
      request: {
        environmentId: v.environmentId,
        pathParams: v.pathParams,
        queryParams: compact(v.queryParams),
        headers,
        ...(body === undefined ? {} : { body }),
        ...(v.credentialRef === '' ? {} : { credentialRef: v.credentialRef }),
      },
      authIntent: v.authIntent,
      preconditions: v.preconditions,
      assertions,
    },
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Only the keys that differ; undefined when nothing differs or a side does not pass the client checks. */
export function toChanges(initial: CaseFormValues, values: CaseFormValues, collectionId: string, operation?: ApiOperation): TestCaseUpdateRequest['changes'] | undefined {
  const before = toDraft(collectionId, initial, operation);
  const after = toDraft(collectionId, values, operation);
  if (!after.ok) return undefined;
  const changes: Record<string, unknown> = {};
  const next: Record<string, unknown> = { ...after.draft };
  delete next['collectionId'];
  const prev: Record<string, unknown> = before.ok ? { ...before.draft } : {};
  for (const [key, value] of Object.entries(next)) if (!same(prev[key], value)) changes[key] = value;
  return Object.keys(changes).length === 0 ? undefined : (changes as TestCaseUpdateRequest['changes']);
}

export function isMaterialChange(changes: TestCaseUpdateRequest['changes'] | undefined): boolean {
  return changes !== undefined && MATERIAL_KEYS.some((k) => k in changes);
}

export function isDirty(state: Pick<CaseFormState, 'initial' | 'values'>): boolean {
  return !same(state.initial, state.values);
}

/** The first message per path wins. */
export function fieldErrorsFrom(details: readonly { path: string; message: string }[] | readonly TestCaseIssue[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of details) if (d.path !== '' && out[d.path] === undefined) out[d.path] = d.message;
  return out;
}
