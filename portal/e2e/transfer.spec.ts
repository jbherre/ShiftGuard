import { readFile } from 'node:fs/promises';
import { expect, expectAccessible, test, type Page } from './fixtures.js';

test.beforeEach(async ({ page }, info) => {
  await page.setExtraHTTPHeaders({ 'x-store': `${info.testId}-${String(info.retry)}` });
});

const signIn = async (page: Page, as: string, to: string) => {
  await page.goto(`/api/auth/login?as=${as}&returnTo=${encodeURIComponent(to)}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
};

async function exportAll(page: Page) {
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Download \d+ exception/ }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toMatch(/^shiftguard-exceptions-\d{4}-\d\d-\d\d\.json$/);
  const buffer = await readFile(await download.path());
  const { exceptions } = JSON.parse(buffer.toString()) as { exceptions: { id: string }[] };
  return { file: { name: 'export.json', mimeType: 'application/json', buffer }, exceptions };
}

test('an exported exception is requested again, without its approvals', async ({ page }) => {
  await signIn(page, 'marco', '/requests');
  await page.getByRole('link', { name: 'Export or import exceptions' }).click();
  const { file, exceptions } = await exportAll(page);
  await expect(page.getByText(/exceptions? downloaded/)).toBeVisible();
  const id = exceptions[0]?.id ?? '';

  // Still in force here: there is nothing to ask for.
  await page.getByLabel('Exported file').setInputFiles(file);
  const row = page.getByRole('row').filter({ hasText: id });
  await expect(row).toContainText('This finding already has an exception in force.');

  await page.goto(`/request?id=${id}`);
  await page.getByLabel('Comment').fill('It moves to another ShiftGuard.');
  await page.getByRole('button', { name: 'Revoke exception' }).click();
  await page.getByRole('button', { name: 'Yes, revoke' }).click();
  await expect(page.getByRole('status')).toContainText('Exception revoked');

  await signIn(page, 'laura', '/transfer');
  await page.getByLabel('Exported file').setInputFiles(file);
  await expect(row).toContainText('Ready to request');
  await page.getByRole('button', { name: /^Request \d exceptions?$/ }).click();
  await expect(page.getByText(/requests? sent\. /)).toBeVisible();
  await row.getByRole('link').click();
  await expect(page.getByText('Waiting for security').first()).toBeVisible();
});

test('a file that is not an export is refused', async ({ page }) => {
  await signIn(page, 'laura', '/transfer');
  await page
    .getByLabel('Exported file')
    .setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(page.getByRole('alert')).toContainText('This is not a ShiftGuard export');
});

test('who cannot request can only export', async ({ page }) => {
  await signIn(page, 'admin', '/transfer');
  await expect(page.getByRole('button', { name: /^Download/ })).toBeVisible();
  await expect(page.getByLabel('Exported file')).toBeHidden();
});

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [375, 1440]) {
    test(`is accessible, ${colorScheme}, ${String(width)} px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await signIn(page, 'laura', '/transfer');
      const { file, exceptions } = await exportAll(page);
      await page.getByLabel('Exported file').setInputFiles(file);
      await expect(page.getByText('Not requested').first()).toBeVisible();
      expect(exceptions.length).toBeGreaterThan(0);
      const wide = () => document.documentElement.scrollWidth > innerWidth;
      expect(await page.evaluate(wide)).toBe(false);
      await expectAccessible(page);
      await page.screenshot({ path: info.outputPath('page.png'), fullPage: true });
    });
  }
}
