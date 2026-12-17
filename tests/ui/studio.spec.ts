import { expect, test, type Page } from '@playwright/test';
import {
  clearCases,
  disconnectAuth,
  duplicatePublicCase,
  collectConsoleErrors,
  issuedFallbackTokens,
  generateWholeCollection,
  goTo,
  importAuthCrud,
  openStudio,
  prepareStateChangingCases,
  screenshot,
  type ThemeName,
} from './helpers.js';

const THEMES: ThemeName[] = ['dark', 'light'];

async function webStorage(page: Page): Promise<string> {
  return (await page.evaluate('JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } })')) as string;
}

for (const theme of THEMES) {
  test.describe(`Studio UI (${theme})`, () => {
    let errors: string[];
    // The browser logs every failed request; a test that provokes a 4xx on purpose lists it here.
    const allowedConsole: RegExp[] = [];

    test.beforeEach(async ({ page, request }) => {
      errors = collectConsoleErrors(page, allowedConsole);
      allowedConsole.length = 0;
      await openStudio(page, theme);
      await clearCases(request);
      await disconnectAuth(request);
    });

    test.afterEach(async ({ page }, testInfo) => {
      await screenshot(page, testInfo, `${theme}-${testInfo.title.slice(0, 40)}`);
      expect(errors, 'console errors').toEqual([]);
    });

    test('import FALLBACK auth-crud spec; Explorer shows operations with auth badges', async ({ page }) => {
      await importAuthCrud(page);
      await goTo(page, 'Collections');
      const explorer = page.locator('.explorer');
      await expect(explorer.getByRole('button', { name: /\/fallback\/v1\/test-resources$/ }).first()).toBeVisible();
      await expect(explorer.getByRole('img', { name: 'Requires auth' }).first()).toBeVisible();
      await expect(explorer.getByRole('img', { name: 'Public' }).first()).toBeVisible();
    });

    test('Auth Manager: authenticate, reauthenticate, disconnect; token absent from DOM and web storage', async ({ page }) => {
      await importAuthCrud(page);
      await goTo(page, 'Security & Settings');
      await page.getByLabel('Profile', { exact: true }).selectOption('fallback-token');
      await page.getByRole('button', { name: 'Authenticate', exact: true }).click();
      const facts = page.locator('.security-card dl.facts');
      await expect(facts.getByText('authenticated', { exact: true })).toBeVisible();
      await expect(facts.getByText('available', { exact: true })).toBeVisible();
      await expect(facts.getByText('Expires')).toBeVisible();

      await page.getByRole('button', { name: 'Reauthenticate' }).click();
      await expect(facts.getByText('authenticated', { exact: true })).toBeVisible();

      // The Studio holds one of the tokens the fallback issued to it; none of them may be in the page or in web storage.
      const issued = await issuedFallbackTokens(page);
      expect(issued.length).toBeGreaterThan(0);
      const html = await page.content();
      const storage = await webStorage(page);
      for (const token of issued) {
        expect(html).not.toContain(token);
        expect(storage).not.toContain(token);
      }
      const password = process.env['FALLBACK_AUTH_PASSWORD'] ?? '';
      expect(html).not.toContain(password);
      expect(await webStorage(page)).not.toContain(password);

      await page.getByRole('button', { name: 'Disconnect' }).click();
      await expect(page.getByText(/Disconnected locally.*no remote revocation was performed/)).toBeVisible();
      await expect(facts.getByText('not available')).toBeVisible();
    });

    test('multi-op selection survives filter, view and theme switches; active operation still sends GET', async ({ page }) => {
      await importAuthCrud(page);
      await goTo(page, 'Collections');
      const explorer = page.locator('.explorer');
      const summary = explorer.getByText(/\d+ of \d+ operations selected/);
      await explorer.getByRole('checkbox', { name: /^Select all in / }).first().check();
      await expect(summary).not.toHaveText(/^0 of/);
      const selected = await summary.textContent();

      await explorer.getByRole('searchbox', { name: 'Filter operations' }).fill('ping');
      await goTo(page, 'Test Designer');
      await page.getByRole('button', { name: /^Switch to (dark|light) theme$/ }).click();
      await expect(explorer.getByText(/\d+ of \d+ operations selected/)).toHaveText(selected ?? '');
      await page.getByRole('button', { name: /^Switch to (dark|light) theme$/ }).click();
      await explorer.getByRole('searchbox', { name: 'Filter operations' }).fill('');

      await explorer.getByRole('button', { name: /\/fallback\/v1\/public\/ping$/ }).click();
      await goTo(page, 'API Client');
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByText(/\b200\b/).first()).toBeVisible();
      await expect(explorer.getByText(/\d+ of \d+ operations selected/)).toHaveText(selected ?? '');
    });

    test('collection-wide generation: summary with per-op rows; second run created 0', async ({ page }) => {
      await importAuthCrud(page);
      await generateWholeCollection(page);
      const summary = page.getByRole('region', { name: 'Generation summary' });
      await expect(summary.locator('tbody tr')).not.toHaveCount(0);
      const created = summary.locator('.generation-counts div', { hasText: 'Created' });
      await expect(created.locator('dd')).not.toHaveText('0');

      await generateWholeCollection(page, 'merge');
      await expect(summary.locator('.generation-counts div', { hasText: 'Created' }).locator('dd')).toHaveText('0');
    });

    test('Select All selects cases hidden by a filter; header checkbox is indeterminate after deselecting one', async ({ page }) => {
      await importAuthCrud(page);
      await generateWholeCollection(page);
      const header = page.getByRole('checkbox', { name: /^Select all \d+ test cases in this collection$/ });
      const total = Number(/Select all (\d+)/.exec((await header.getAttribute('aria-label')) ?? '')?.[1]);
      expect(total).toBeGreaterThan(1);

      const filters = page.getByRole('search', { name: 'Test case filters' });
      await filters.getByRole('button', { name: 'GET', exact: true }).click();
      await page.getByRole('button', { name: `Select All (${total})` }).click();
      await expect(page.getByRole('region', { name: 'Selection summary' })).toContainText(`Selected ${total}`);

      await filters.getByRole('button', { name: 'GET', exact: true }).click();
      await expect(header).toBeChecked();
      await page.locator('main').getByRole('checkbox', { name: /^Select (?!all)/ }).first().uncheck();
      await expect(header).toHaveJSProperty('indeterminate', true);
    });

    test('add manual case: unsafe header is a field error; edit, duplicate and delete with confirmation', async ({ page }) => {
      allowedConsole.push(/status of 400/);
      await importAuthCrud(page);
      await goTo(page, 'Test Designer');
      await page.getByRole('button', { name: 'Add Test Case' }).click();
      const drawer = page.getByRole('dialog');
      await drawer.getByLabel('Name', { exact: true }).fill('ui manual case');
      await drawer.getByLabel('Operation', { exact: true }).selectOption({ label: 'GET /fallback/v1/public/ping' });
      await drawer.getByRole('radio', { name: 'No credentials' }).check();

      await drawer.getByRole('button', { name: 'Add header' }).click();
      await drawer.getByLabel('Header 1 name').fill('Authorization');
      await drawer.getByLabel('Header 1 value').fill('Bearer abc');
      await drawer.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(drawer.locator('.error').first()).toBeVisible();
      await drawer.getByRole('button', { name: 'Remove header 1' }).click();

      await drawer.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(drawer).toBeHidden();
      await expect(page.getByRole('row', { name: /ui manual case/ })).toBeVisible();

      await page.getByRole('row', { name: /ui manual case/ }).getByRole('button', { name: 'Edit' }).click();
      await drawer.getByLabel('Name', { exact: true }).fill('ui manual renamed');
      await drawer.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(drawer).toBeHidden();
      const renamed = page.getByRole('row', { name: /ui manual renamed/ });
      await expect(renamed).toHaveCount(1);

      // Duplicating stores the copy and opens it for editing.
      await renamed.getByRole('button', { name: 'Duplicate' }).click();
      await expect(drawer.getByLabel('Name', { exact: true })).toHaveValue('ui manual renamed (copy)');
      await drawer.getByRole('button', { name: 'Cancel' }).click();
      await expect(drawer).toBeHidden();
      await expect(page.getByRole('row', { name: /ui manual renamed/ })).toHaveCount(2);

      await page.getByRole('row', { name: /ui manual renamed/ }).first().getByRole('button', { name: 'Delete' }).click();
      const confirm = page.getByRole('dialog', { name: 'Delete test definition?' });
      await expect(confirm).toContainText(/does not send any request to the API/);
      await confirm.getByRole('button', { name: /^Delete/ }).click();
      await expect(page.getByRole('row', { name: /ui manual renamed/ })).toHaveCount(1);
    });

    test('Run All Eligible over 20: dialog shows count, limit and batches; runs batch 1 only', async ({ page }) => {
      await importAuthCrud(page);
      await generateWholeCollection(page);
      await duplicatePublicCase(page, 40);
      await page.reload();
      await goTo(page, 'Test Designer');
      await page.getByRole('button', { name: /^Run All Eligible \(\d+\)$/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Preflight' });
      await expect(dialog.getByText(/max 20 cases per run/)).toBeVisible();
      await expect(dialog.getByText(/Batch 1: 20 cases$/)).toBeVisible();
      await expect(dialog.getByText(/Batch 2: \d+ cases$/)).toBeVisible();
      await expect(dialog.getByText(/Blocked cases \(\d+\)/)).toBeVisible();
      await dialog.getByRole('button', { name: /^Run batch 1 of \d+/ }).click();
      await expect(dialog.getByRole('button', { name: /^Run batch 2 of \d+/ })).toBeVisible();
      await expect(dialog.getByText(/Batch 1: 20 cases \(done\)/)).toBeVisible();
      await expect(dialog.getByText(/Batch 2: \d+ cases$/)).toBeVisible();
    });

    test('CRUD with confirmation: state-changing case runs only after per-case confirmation', async ({ page }) => {
      await importAuthCrud(page);
      await goTo(page, 'Security & Settings');
      await page.getByLabel('Profile', { exact: true }).selectOption('fallback-token');
      await page.getByRole('button', { name: 'Authenticate', exact: true }).click();
      await expect(page.locator('.security-card dl.facts').getByText('authenticated', { exact: true })).toBeVisible();
      await generateWholeCollection(page);
      await prepareStateChangingCases(page);
      await page.reload();
      await goTo(page, 'Test Designer');
      await page.getByRole('combobox', { name: 'Operation filter' }).selectOption({ label: 'POST /fallback/v1/test-resources' });
      await page.getByRole('button', { name: /^Select Filtered/ }).click();
      await page.getByRole('button', { name: /^Run Selected/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Preflight' });
      await expect(dialog.getByRole('heading', { name: 'State-changing requests' })).toBeVisible();
      const confirmAll = dialog.getByRole('checkbox', { name: /^Confirm all \d+ state-changing requests/ });
      await expect(confirmAll).not.toBeChecked();
      await confirmAll.check();
      await dialog.getByRole('button', { name: /^Run (batch|\d+ eligible)/ }).click();
      await goTo(page, 'Reports');
      await expect(page.getByRole('button', { name: 'Open' }).first()).toBeVisible();
    });

    test('Reports: history lists the run; design-only card is labelled', async ({ page }) => {
      await importAuthCrud(page);
      await generateWholeCollection(page);
      await duplicatePublicCase(page, 12);
      await page.reload();
      await goTo(page, 'Test Designer');
      await page.getByRole('button', { name: /^Run All Eligible/ }).click();
      await page.getByRole('dialog', { name: 'Preflight' }).getByRole('button', { name: /^Run (batch|\d+ eligible)/ }).click();
      await goTo(page, 'Reports');
      await expect(page.getByRole('button', { name: 'Open' }).first()).toBeVisible();
      await expect(page.getByText('Design only — not execution coverage')).toBeVisible();
    });

    test('no console errors across the main views', async ({ page }) => {
      await importAuthCrud(page);
      for (const view of ['Collections', 'API Client', 'Test Designer', 'Test Runner', 'Reports', 'Playwright Export', 'AI Assistant', 'Security & Settings']) {
        await goTo(page, view);
        await expect(page.locator('main')).toBeVisible();
      }
      expect(errors).toEqual([]);
    });
  });
}
