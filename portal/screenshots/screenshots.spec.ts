import { expect, test, type Page } from '@playwright/test';

const OUT = '../docs/images';
const HARNESS = 'http://localhost:5173/';
test.use({ viewport: { width: 1360, height: 850 }, deviceScaleFactor: 1.5 });

/** Everything in its final state: fonts loaded and nothing moving. */
async function open(page: Page, url: string, colorScheme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme });
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}
const signedIn = (to: string) => `/api/auth/login?as=ana&returnTo=${encodeURIComponent(to)}`;
const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png` });

test('login', async ({ page }) => {
  await open(page, '/', 'dark');
  await shot(page, 'portal-login');
});

for (const theme of ['light', 'dark'] as const) {
  test(`overview, ${theme}`, async ({ page }) => {
    await open(page, signedIn('/'), theme);
    const fix = page.getByRole('listitem').filter({ hasText: 'Fix terraform/main.tf' });
    await fix.getByRole('checkbox').check();
    // Pointing at a fix lights only its cells: show them all.
    await page.mouse.move(0, 0);
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      window.scrollTo(0, 0);
    });
    await shot(page, `portal-overview-${theme}`);
  });
}

test('finding', async ({ page }) => {
  await open(page, signedIn('/findings'), 'light');
  await page.getByRole('link', { name: /SQL injection possibility in key/ }).click();
  await expect(page.getByRole('dialog')).toContainText('How to fix it');
  await shot(page, 'portal-finding');
});

test('repository', async ({ page }) => {
  await open(page, signedIn('/repository?id=contoso/Store/payments-api'), 'light');
  await page.getByRole('heading', { name: 'Vulnerable code' }).scrollIntoViewIfNeeded();
  await shot(page, 'portal-repository');
});

test('repositories', async ({ page }) => {
  await open(page, signedIn('/repositories'), 'light');
  await shot(page, 'portal-repositories');
});

test('admin', async ({ page }) => {
  await open(page, signedIn('/admin').replace('as=ana', 'as=admin'), 'light');
  await shot(page, 'portal-admin');
});

test('requests', async ({ page }) => {
  await open(page, signedIn('/requests?view=all').replace('as=ana', 'as=marco'), 'light');
  await shot(page, 'portal-requests');
  await page
    .getByRole('row')
    .filter({ hasText: 'Waiting for security' })
    .getByRole('link')
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Your decision' })).toBeVisible();
  await shot(page, 'portal-request');
});

test('request form', async ({ page }) => {
  const finding = signedIn('/findings?group=none&severity=high&q=RDS');
  await open(page, finding.replace('as=ana', 'as=laura'), 'light');
  await page.getByRole('link', { name: /RDS is not publicly accessible/ }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Request an exception' }).click();
  await page.getByRole('radio', { name: 'Fix pending' }).check();
  await shot(page, 'portal-request-form');
});

test('pipeline', async ({ page }) => {
  await open(page, signedIn('/pipeline?id=contoso/Store/1'), 'light');
  await shot(page, 'portal-pipeline');
});

test('phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, signedIn('/'), 'dark');
  await shot(page, 'portal-phone');
});

test('build tab', async ({ page }) => {
  await open(page, HARNESS, 'light');
  await shot(page, 'build-tab');
});

test('hub', async ({ page }) => {
  await open(page, `${HARNESS}?view=hub`, 'light');
  await shot(page, 'hub');
  await open(page, `${HARNESS}?view=hub&theme=dark`, 'dark');
  await shot(page, 'hub-dark');
});
