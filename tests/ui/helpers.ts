import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';

export type ThemeName = 'dark' | 'light';

export const FALLBACK_ORIGIN = 'http://127.0.0.1:4010';
export const AUTH_CRUD_SPEC_URL = `${FALLBACK_ORIGIN}/fallback/auth-crud/openapi.json`;

/** Collects console errors and uncaught page errors; assert it is empty at the end of a test. */
export function collectConsoleErrors(page: Page, allowed: readonly RegExp[] = []): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !allowed.some((a) => a.test(msg.text()))) errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

/** Opens the Studio and switches to the requested theme by clicking the toggle, never by writing storage. */
export async function openStudio(page: Page, theme: ThemeName): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Qtek API Testing Studio' })).toBeVisible();
  const root = page.locator('html');
  if ((await root.getAttribute('data-theme')) !== theme) {
    await page.getByRole('button', { name: /^Switch to (dark|light) theme$/ }).click();
  }
  await expect(root).toHaveAttribute('data-theme', theme);
}

export async function goTo(page: Page, label: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: label }).click();
}

/** Imports the FALLBACK auth-crud spec through the Import panel and waits for the success line. */
export async function importAuthCrud(page: Page): Promise<void> {
  await goTo(page, 'Collections');
  await page.getByRole('tab', { name: 'OpenAPI URL' }).click();
  await page.getByLabel('OpenAPI URL', { exact: true }).fill(AUTH_CRUD_SPEC_URL);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText(/^Imported .* operations/)).toBeVisible();
}

export async function screenshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
}

interface ListedCase {
  id: string;
  operationId: string;
  revision: number;
  reviewStatus: string;
}

async function storedCases(page: Page | APIRequestContext): Promise<ListedCase[]> {
  const request = 'request' in page ? page.request : page;
  const collections = (await (await request.get('/api/collections')).json()) as { collections: { id: string }[] };
  const found: ListedCase[] = [];
  for (const c of collections.collections) {
    const listed = (await (await request.get(`/api/tests?collectionId=${encodeURIComponent(c.id)}`)).json()) as { testCases: ListedCase[] };
    found.push(...listed.testCases);
  }
  return found;
}

/** Test setup: deletes every stored case so each test starts from an empty repository. */
export async function clearCases(request: APIRequestContext): Promise<void> {
  for (const c of await storedCases(request)) await request.delete(`/api/tests/${c.id}?expectedRevision=${c.revision}`);
}

/** Test setup through the Studio API (same origin as the page): approves every stored case that still needs review. */
export async function approveAllCases(page: Page): Promise<number> {
  let approved = 0;
  for (const c of await storedCases(page)) {
    if (c.reviewStatus !== 'review-required') continue;
    const res = await page.request.post(`/api/tests/${c.id}/approve`, { data: { expectedRevision: c.revision } });
    if (res.ok()) approved += 1;
  }
  return approved;
}

/** The tokens the FALLBACK fixture has issued so far; the Studio holds one of them, so none may appear in the page. */
export async function issuedFallbackTokens(page: Page): Promise<string[]> {
  const res = await page.request.get(`${FALLBACK_ORIGIN}/fallback/v1/auth/issued`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { tokens: string[] }).tokens;
}

/**
 * Runs a whole-collection generation with every category through the dialog and waits for the summary.
 * Deleted generated cases are tombstoned, so a fresh start needs "replace generated" to bring them back.
 */
export async function generateWholeCollection(page: Page, mergeMode: 'merge' | 'replace-generated' = 'replace-generated'): Promise<void> {
  await goTo(page, 'Test Designer');
  await page.getByRole('button', { name: 'Generate Test Cases' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: /Whole collection/ }).check();
  for (const category of await dialog.getByRole('group', { name: 'Categories' }).getByRole('checkbox').all()) await category.check();
  await dialog.getByRole('radio', { name: mergeMode === 'merge' ? /^\s*Merge/ : /Replace generated cases/ }).check();
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click();
  if (mergeMode === 'replace-generated') await page.getByRole('dialog', { name: 'Replace generated cases?' }).getByRole('button', { name: 'Replace generated cases' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('region', { name: 'Generation summary' })).toBeVisible();
}

/** Test setup: drops the server-held token so every test starts unauthenticated. */
export async function disconnectAuth(request: APIRequestContext): Promise<void> {
  await request.post('/api/auth/disconnect', { data: { profileId: 'fallback-token' } });
}

/**
 * Test setup: the generated fixture has fewer than 21 executable cases, so the public GET case is duplicated through
 * the Studio API until `total` stored cases exist. A duplicate always needs review again, so every case is approved afterwards.
 */
export async function duplicatePublicCase(page: Page, total: number): Promise<void> {
  const cases = await storedCases(page);
  const publicCase = cases.find((c) => c.operationId === 'publicPing');
  expect(publicCase).toBeDefined();
  for (let n = cases.length; n < total; n += 1) {
    const res = await page.request.post(`/api/tests/${publicCase?.id}/duplicate`, { data: { expectedRevision: publicCase?.revision } });
    expect(res.ok()).toBe(true);
  }
  await approveAllCases(page);
}

const STATE_CHANGING_OPERATIONS = ['createTestResource', 'replaceTestResource', 'updateTestResource', 'deleteTestResource'];

/**
 * Test setup: the generator leaves the state-changing cases as drafts (no credential, empty path value, no body).
 * This fills them in through the Studio API with a test-owned resource id, then approves every case.
 */
export async function prepareStateChangingCases(page: Page): Promise<void> {
  const listed = (await (await page.request.get('/api/collections')).json()) as { collections: { id: string }[] };
  for (const collection of listed.collections) {
    const cases = ((await (await page.request.get(`/api/tests?collectionId=${encodeURIComponent(collection.id)}`)).json()) as { testCases: (ListedCase & { request: Record<string, unknown> })[] }).testCases;
    for (const c of cases.filter((x) => STATE_CHANGING_OPERATIONS.includes(x.operationId))) {
      const pathParams = c.request['pathParams'] as Record<string, string>;
      const rest = { ...c.request };
      delete rest['operationId'];
      const request = {
        ...rest,
        credentialRef: 'fallback-token',
        pathParams: Object.fromEntries(Object.keys(pathParams).map((name) => [name, 'qtek-test-ui-1'])),
        ...(c.operationId === 'deleteTestResource' ? {} : { body: { name: 'qtek-ui' } }),
      };
      const res = await page.request.patch(`/api/tests/${c.id}`, { data: { expectedRevision: c.revision, changes: { request } } });
      expect(res.ok(), await res.text()).toBe(true);
    }
  }
  await approveAllCases(page);
}
