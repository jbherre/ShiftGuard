import { expect, expectAccessible, test, type Page } from './fixtures.js';

const signIn = async (page: Page, to = '/', as = 'ana') => {
  await page.goto(`/api/auth/login?as=${as}&returnTo=${encodeURIComponent(to)}`);
};
const PIPELINE = '/pipeline?id=contoso/Store/1';
const REPOSITORY = '/repository?id=contoso/Store/platform-infra';

test('signs in, plans fixes and opens a pipeline', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('What must not reach');
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('4 of 5 repositories');

  const fix = page.getByRole('listitem').filter({ hasText: 'Fix terraform/main.tf' });
  await fix.getByRole('checkbox').check();
  await expect(page.getByText('platform-infra would open')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('3 of 5 repositories would');

  await page.getByRole('link', { name: 'payments-api' }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('payments-api');
  // From the vulnerable file to its findings, and to its line of code.
  const file = page.getByRole('row').filter({ hasText: 'app/requirements.txt' });
  await expect(
    file.getByRole('link', { name: 'View the code of app/requirements.txt' }),
  ).toHaveAttribute('href', /^https:\/\/github\.com\/.+\/requirements\.txt#L\d+$/);
  await page.getByRole('link', { name: 'app/requirements.txt', exact: true }).first().click();
  await expect(page.getByRole('searchbox')).toHaveValue('app/requirements.txt');

  await page.getByRole('link', { name: 'payments-api' }).first().click();
  await expect(page.getByRole('heading', { name: 'Latest scans' })).toBeVisible();
});

test('only an administrator sees sample data, with a warning on every page', async ({ page }) => {
  // This account has no reports: whatever shows up is the sample.
  await page.setExtraHTTPHeaders({ 'x-demo': 'empty' });
  await signIn(page, '/admin', 'admin');
  await expect(page.getByText('No pipeline has sent a report yet')).toBeVisible();
  await page.getByRole('radio', { name: 'Sample data' }).click();
  await expect(page.getByRole('radio', { name: 'Sample data' })).toBeChecked();
  await expect(page.getByText('You are looking at sample data')).toBeVisible();
  await page.getByRole('link', { name: 'Repositories' }).click();
  await expect(page.getByRole('link', { name: 'platform-infra' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'network-module' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to real data' }).click();
  await expect(page.getByText('No report has arrived yet')).toBeVisible();
  await expect(page.getByText('You are looking at sample data')).toBeHidden();

  await signIn(page, '/admin');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page does not exist');
  await expect(page.getByRole('link', { name: 'Admin' })).toBeHidden();
});

test('the public demo works alone, without an account or a server', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await page.goto('http://localhost:5176/ShiftGuard/');
  await expect(page.getByText('Public demo with invented data')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('4 of 5 repositories');
  await page.getByRole('link', { name: 'payments-api' }).first().click();
  await expect(page.getByRole('heading', { name: 'Vulnerable code' })).toBeVisible();
  await expect(page).toHaveURL(/\/ShiftGuard\/repository\?id=/);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('payments-api');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden();
  expect(asked.filter((path) => !path.startsWith('/ShiftGuard/'))).toEqual([]);
  expect(asked.filter((path) => path.includes('/api/'))).toEqual([]);
});

test('keeps the filters and the open finding in the address', async ({ page }) => {
  await signIn(page, '/findings');
  await page.getByRole('searchbox').fill('lodash');
  await expect(page.getByText(/^6 findings/)).toBeVisible();
  await page.getByRole('link', { name: 'Command injection via template' }).click();
  await expect(page.getByRole('dialog')).toContainText('Upgrade lodash');

  await page.reload();
  await expect(page.getByRole('dialog')).toContainText('Upgrade lodash');
  await expect(page.getByRole('searchbox', { includeHidden: true })).toHaveValue('lodash');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page).toHaveURL(/\/findings\?q=lodash$/);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByText(/^130 findings/)).toBeVisible();
});

test('finds a repository only with the keyboard', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('repositories');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('base-im');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('base-image');
});

test('uses its own fonts, the same on every system', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('repositories');
  const loaded = await page.evaluate(async () => {
    const family = getComputedStyle(document.body).fontFamily.split(',')[0] ?? '';
    await document.fonts.ready;
    return [...document.fonts].some(
      (face) => face.status === 'loaded' && family.includes(face.family.replaceAll('"', '')),
    );
  });
  expect(loaded).toBe(true);
});

test('remembers the language and the theme', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: /ver en español/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('detenidos');
  await page.getByRole('button', { name: /tema/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
});

test('signs out, and says it when the session ends or has no role', async ({ page, context }) => {
  await signIn(page, '/', 'none');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account has no role');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();

  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('repositories');
  await context.clearCookies();
  await page.getByRole('link', { name: 'Findings', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your session was closed');
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/findings$/);
});

test('explains an empty account, a failure and a wrong address', async ({ page }) => {
  await signIn(page, '/pipeline?id=contoso/Store/99');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page does not exist');
  await page.goto('/nowhere');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page does not exist');

  await page.setExtraHTTPHeaders({ 'x-demo': 'empty' });
  await page.goto('/');
  await expect(page.getByText('No report has arrived yet')).toBeVisible();
  await page.setExtraHTTPHeaders({});

  await page.route('**/api/overview', (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('could not be loaded', { timeout: 15_000 });
  await page.unroute('**/api/overview');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('4 of 5');
});

const VIEWS = {
  login: undefined,
  overview: '/',
  repositories: '/repositories',
  repository: REPOSITORY,
  pipeline: PIPELINE,
  findings: '/findings',
  admin: '/admin',
};
for (const [name, path] of Object.entries(VIEWS)) {
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const width of [390, 768, 1440]) {
      test(`${name} is accessible, ${colorScheme}, ${String(width)} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        // Reduced motion: colors are measured in their final state.
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await (path === undefined
          ? page.goto('/')
          : signIn(page, path, name === 'admin' ? 'admin' : 'ana'));
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.waitForLoadState('networkidle');
        if (name === 'findings') {
          await page.getByRole('link', { name: /SQL injection possibility/ }).click();
          await expect(page.getByRole('dialog')).toContainText('How to fix it');
        }
        await expectAccessible(page);
      });
    }
  }
}
