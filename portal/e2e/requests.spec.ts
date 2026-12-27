import { expect, expectAccessible, test, type Page } from './fixtures.js';

// Each test has its own requests in memory: what one approves does not reach the others.
test.beforeEach(async ({ page }, info) => {
  await page.setExtraHTTPHeaders({ 'x-store': `${info.testId}-${String(info.retry)}` });
});

const signIn = async (page: Page, as: string, to = '/requests') => {
  await page.goto(`/api/auth/login?as=${as}&returnTo=${encodeURIComponent(to)}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
};

interface Row {
  id: string;
  phase: string;
}
/** The numbers of the sample depend on the date: its requests are found by their state. */
const inState = async (page: Page, phase: string): Promise<string> => {
  const found = await page.evaluate(async (wanted) => {
    const response = await fetch('/api/requests');
    const { items } = (await response.json()) as { items: Row[] };
    return items.find((r) => r.phase === wanted)?.id;
  }, phase);
  if (found === undefined) throw new Error(`The sample has no request in ${phase}`);
  return found;
};
const openIn = async (page: Page, as: string, phase: string): Promise<string> => {
  await signIn(page, as);
  const id = await inState(page, phase);
  await page.goto(`/request?id=${id}`);
  await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible();
  return id;
};
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const FINDING = 'Ensure all data stored in RDS is not publicly accessible';
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });

async function openForm(page: Page): Promise<void> {
  await signIn(page, 'laura', '/findings?group=none&severity=high&q=RDS');
  await page.getByRole('link', { name: FINDING }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Request an exception' }).click();
  await expect(h1(page)).toHaveText('Request an exception');
}
async function fillPlan(page: Page): Promise<void> {
  await page.getByRole('radio', { name: 'Fix pending' }).check();
  await page.getByLabel('Reason').fill('The database moves to a private network next sprint.');
  await page.getByLabel('Who is responsible').fill('Platform team');
  await page.getByLabel('Ticket').fill('https://dev.azure.com/contoso/Store/_workitems/edit/7');
  await page.getByLabel('Expires on').fill(day(20));
}
async function decide(page: Page, button: string, comment: string): Promise<void> {
  await page.getByLabel('Comment').fill(comment);
  await page.getByRole('button', { name: button, exact: true }).click();
}

test('a high finding is requested by one person and approved by two others', async ({ page }) => {
  await openForm(page);
  await fillPlan(page);
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('status')).toContainText('It now waits for a security approver');
  await expect(h1(page)).toHaveText(FINDING);
  // Nobody approves what they asked for.
  await expect(page.getByText('You requested it, so someone else')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeHidden();
  const id = (await page.title()).split(' ')[0] ?? '';
  const url = page.url();

  // The finding opens over the request, and leads back to it.
  await page.getByRole('link', { name: 'See the finding' }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: `See ${id}` })).toBeVisible();
  await page.keyboard.press('Escape');

  await signIn(page, 'marco');
  await expect(h1(page)).toHaveText('2 exceptions wait for your decision');
  await page.getByRole('link', { name: id, exact: true }).click();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByLabel('Comment')).toBeFocused();
  await expect(page.getByText('This field is required.')).toBeVisible();
  await decide(page, 'Approve', 'The plan is realistic and the date is close.');
  await expect(page.getByRole('status')).toContainText('It now waits for the risk owner');
  await expect(page.getByText('You approved the previous step')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'In the pipeline' })).toBeHidden();

  await signIn(page, 'ines', url.slice(url.indexOf('/request')));
  await decide(page, 'Approve', 'Accepted until the move is finished.');
  await expect(page.getByRole('status').filter({ hasText: 'Approved' })).toContainText(
    'ready for the pipeline',
  );
  await expect(page.getByText('applies it on its own. There is nothing to copy')).toBeVisible();
  await expect(page.getByRole('link', { name: 'See how' })).toBeVisible();

  await page.getByRole('link', { name: 'Audit' }).click();
  const row = page.getByRole('row').filter({ hasText: id });
  await expect(row).toHaveCount(3);
  await expect(row.first()).toContainText('ines@example.com');
  await expect(row.first()).toContainText('Risk owner');
});

test('the form explains each error and keeps what was written', async ({ page }) => {
  await openForm(page);
  await expect(page.getByRole('button', { name: 'Send request' })).toBeHidden();
  await page.getByRole('radio', { name: 'Accepted risk' }).check();
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByLabel('Reason')).toBeFocused();
  await expect(page.getByText('This field is required.')).toHaveCount(6);
  await page.getByLabel('Impact').fill('Short');
  await expect(page.getByText('Write at least 20 characters.')).toBeVisible();

  await fillPlan(page);
  await page.getByLabel('Expires on').fill(day(200));
  await expect(page.getByText(/^Choose a date from/)).toBeVisible();
  await page.getByLabel('Ticket').fill('http://intranet/7');
  await expect(page.getByText(/starts with https/)).toBeVisible();
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByLabel('Ticket')).toBeFocused();
  await fillPlan(page);

  await page.route('**/api/requests', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 409, json: { error: 'already-open' } })
      : route.fallback(),
  );
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('alert')).toContainText('already has a request in progress');
  await expect(page.getByLabel('Who is responsible')).toHaveValue('Platform team');
  await page.unroute('**/api/requests');

  // The session ends while writing: after signing in, the text is still there.
  const url = page.url();
  await page.context().clearCookies();
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(h1(page)).toHaveText('Your session was closed');
  await signIn(page, 'laura', url.slice(url.indexOf('/request-new')));
  await expect(page.getByLabel('Who is responsible')).toHaveValue('Platform team');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('status')).toContainText('It now waits for a security approver');
});

test('sends the hash that CloudFront needs, of the exact body', async ({ page }) => {
  await openForm(page);
  await fillPlan(page);
  await page.getByLabel('Reason').fill('Está en el plan: migración a otra red, sin ñapas.');
  const sent = page.waitForRequest((r) => r.method() === 'POST');
  await page.getByRole('button', { name: 'Send request' }).click();
  const request = await sent;
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256')
    .update(request.postDataBuffer() ?? '')
    .digest('hex');
  expect(request.headers()['x-amz-content-sha256']).toBe(hash);
});

test('changes are requested, answered and reviewed again', async ({ page }) => {
  const id = await openIn(page, 'marco', 'pending-security');
  await decide(page, 'Request changes', 'Say what protects it until then.');
  await expect(page.getByRole('status')).toContainText('Changes requested');

  await signIn(page, 'laura', `/request?id=${id}`);
  await page.getByRole('link', { name: 'Answer and send again' }).click();
  await expect(page.getByText('Say what protects it until then.')).toBeVisible();
  const reason = page.getByLabel('Reason');
  await expect(reason).toHaveValue(/email templates/);
  await reason.fill('Needs new tests; the firewall blocks the attack until then.');
  await page.getByRole('button', { name: 'Send again' }).click();
  await expect(page.getByRole('status')).toContainText('Sent again');
  await expect(page.getByRole('listitem').filter({ hasText: 'Changes requested' })).toBeHidden();

  await signIn(page, 'marco', `/request?id=${id}`);
  await expect(page.getByText('the firewall blocks the attack')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
});

test('rejecting, withdrawing and revoking are asked twice', async ({ page }) => {
  await openIn(page, 'marco', 'pending-security');
  await decide(page, 'Reject', 'There is a fixed version already.');
  const question = page.getByRole('group', { name: /^Reject EXC-/ });
  await expect(question).toBeFocused();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Comment')).toHaveValue('There is a fixed version already.');
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  await page.getByRole('button', { name: 'Yes, reject' }).click();
  await expect(page.getByRole('status')).toContainText('Rejected.');

  // Without a comment: it was only theirs.
  await openIn(page, 'laura', 'changes-requested');
  await page.getByRole('button', { name: 'Withdraw request' }).click();
  await page.getByRole('button', { name: 'Yes, withdraw' }).click();
  await expect(page.getByRole('status')).toContainText('Request withdrawn.');

  await openIn(page, 'ines', 'approved');
  await decide(page, 'Revoke exception', 'The bucket will hold private files.');
  await expect(page.getByText(/The next scan stops applying it/)).toBeVisible();
  await page.getByRole('button', { name: 'Yes, revoke' }).click();
  await expect(page.getByRole('status')).toContainText('Exception revoked.');
  await expect(page.getByRole('heading', { name: 'In the pipeline' })).toBeHidden();
});

test('nobody decides over something that changed meanwhile', async ({ page, context }, info) => {
  const id = await openIn(page, 'marco', 'pending-security');
  // Another approver, in another browser, was faster.
  const other = await context.browser()?.newPage({
    baseURL: 'http://localhost:5175',
    extraHTTPHeaders: { 'x-store': `${info.testId}-${String(info.retry)}` },
  });
  if (other === undefined) throw new Error('No browser');
  await signIn(other, 'ana', `/request?id=${id}`);
  await decide(other, 'Request changes', 'Which sprint is it? Please say it.');
  await expect(other.getByRole('status')).toContainText('Changes requested');
  await other.close();

  await decide(page, 'Approve', 'The plan is realistic.');
  await expect(page.getByRole('alert')).toContainText('Someone changed it');
  await expect(page.getByText('Which sprint is it? Please say it.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeHidden();
});

test('a request sent again has to be read before deciding', async ({ page, context }, info) => {
  const id = await openIn(page, 'marco', 'pending-security');
  const other = await context.browser()?.newPage({
    baseURL: 'http://localhost:5175',
    extraHTTPHeaders: { 'x-store': `${info.testId}-${String(info.retry)}` },
  });
  if (other === undefined) throw new Error('No browser');
  await signIn(other, 'ana', `/request?id=${id}`);
  await decide(other, 'Request changes', 'Which sprint is it? Please say it.');
  await expect(other.getByRole('status')).toContainText('Changes requested');
  await signIn(other, 'laura', `/request?id=${id}`);
  await other.getByRole('link', { name: 'Answer and send again' }).click();
  await other.getByLabel('Reason').fill('Planned for the sprint that ends on January 20.');
  await other.getByRole('button', { name: 'Send again' }).click();
  await expect(other.getByRole('status')).toContainText('Sent again');
  await other.close();

  const comment = 'The plan is realistic.';
  const approve = page.getByRole('button', { name: 'Approve', exact: true });
  await decide(page, 'Approve', comment);
  await expect(page.getByText('This request changed after you opened it')).toBeVisible();
  await expect(page.getByText('Planned for the sprint that ends')).toBeVisible();
  await expect(approve).toBeDisabled();
  await page.getByRole('button', { name: 'I have read it' }).click();
  await expect(page.getByLabel('Comment')).toHaveValue(comment);
  await approve.click();
  await expect(page.getByRole('status')).toContainText('It now waits for the risk owner');
});

test('signing out in one tab clears what was being written in the others', async ({
  page,
  context,
}) => {
  await openForm(page);
  await fillPlan(page);
  const drafts = () =>
    page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('sg-draft')).length);
  await expect.poll(drafts).toBe(1);
  const tab = await context.newPage();
  await tab.goto('/requests');
  await tab.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(drafts).toBe(0);
});

test('the list keeps what to show in the address', async ({ page }) => {
  await signIn(page, 'marco');
  const menu = page.getByRole('navigation').getByRole('link', { name: /Exceptions/ });
  await expect(menu).toHaveAccessibleName('Exceptions 1 waits for you');
  await expect(page.getByRole('radio', { name: 'Waiting for me 1' })).toBeChecked();
  await page.getByRole('radio', { name: 'All 6' }).check();
  await expect(page.getByRole('row')).toHaveCount(7);
  await page.getByLabel('Status').selectOption({ label: 'Rejected' });
  await expect(page).toHaveURL(/view=all&state=rejected/);
  await page.reload();
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.getByRole('radio', { name: 'Mine 0' }).check();
  await expect(page.getByText('You have not requested any exception')).toBeVisible();
  await page.goto('/requests?view=all&state=revoked');
  await page.getByRole('button', { name: 'See all states' }).click();
  await expect(page.getByRole('row')).toHaveCount(7);

  await signIn(page, 'laura');
  await expect(h1(page)).toHaveText('Exceptions');
  await expect(page.getByRole('radio', { name: 'All 6' })).toBeChecked();
});

test('each role sees only what it can do', async ({ page }) => {
  await signIn(page, 'laura', '/audit');
  await expect(h1(page)).toHaveText('This page does not exist');
  await expect(page.getByRole('link', { name: 'Audit' })).toBeHidden();
  // A risk owner approves, but does not ask.
  await signIn(page, 'ines', '/findings?group=none&severity=high&q=RDS');
  await page.getByRole('link', { name: FINDING }).click();
  await expect(page.getByRole('dialog')).toContainText('How to fix it');
  await expect(page.getByRole('link', { name: 'Request an exception' })).toBeHidden();
  await page.goto('/request?id=EXC-2020-0001');
  await expect(h1(page)).toHaveText('This page does not exist');
});

test('sample data of an administrator can be read, not changed', async ({ page }) => {
  await signIn(page, 'lead', '/admin');
  await page.getByRole('radio', { name: 'Sample data' }).click();
  await expect(page.getByText('You are looking at sample data')).toBeVisible();
  await page.getByRole('link', { name: /Exceptions/ }).click();
  await page.getByRole('link', { name: /^EXC-/ }).first().click();
  await expect(page.getByText('sample data, which is not stored')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  await expect(page.getByLabel('Comment')).toBeDisabled();
});

test('in the public demo the visitor asks as one person and approves as others', async ({
  page,
}) => {
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await page.goto('http://localhost:5176/ShiftGuard/');
  const as = page.getByLabel('See it as');
  await expect(as).toHaveValue('SecurityApprover');
  await expect(page.getByText('lost when you reload')).toBeVisible();

  await as.selectOption('Developer');
  await expect(page.getByRole('link', { name: 'Audit' })).toBeHidden();
  await page.getByRole('link', { name: 'Findings', exact: true }).click();
  await page.getByRole('searchbox').fill('RDS');
  await page.getByRole('link', { name: FINDING }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Request an exception' }).click();
  await fillPlan(page);
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('status')).toContainText('It now waits for a security approver');

  await as.selectOption('SecurityApprover');
  await decide(page, 'Approve', 'The plan is realistic and the date is close.');
  await expect(page.getByRole('status')).toContainText('It now waits for the risk owner');
  await as.selectOption('RiskOwner');
  await decide(page, 'Approve', 'Accepted until the move is finished.');
  await expect(page.getByRole('heading', { name: 'In the pipeline' })).toBeVisible();
  expect(asked.filter((path) => !path.startsWith('/ShiftGuard/'))).toEqual([]);

  // Nothing is stored: a reload starts over.
  await page.reload();
  await expect(h1(page)).toHaveText('This page does not exist');
  await expect(as).toHaveValue('SecurityApprover');
});

const VIEWS = {
  list: { as: 'marco' },
  detail: { as: 'marco', phase: 'pending-security' },
  approved: { as: 'laura', phase: 'approved' },
  changes: { as: 'laura', phase: 'changes-requested' },
  form: { as: 'laura' },
  audit: { as: 'lead' },
} as const;
for (const [name, view] of Object.entries(VIEWS)) {
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const width of [360, 768, 1440]) {
      test(`${name} is accessible, ${colorScheme}, ${String(width)} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        if ('phase' in view) await openIn(page, view.as, view.phase);
        else if (name === 'form') {
          await openForm(page);
          await page.getByRole('radio', { name: 'Accepted risk' }).check();
          await page.getByRole('button', { name: 'Send request' }).click();
        } else await signIn(page, view.as, name === 'audit' ? '/audit' : '/requests?view=all');
        if (name === 'detail') {
          await decide(page, 'Reject', 'There is a fixed version already.');
          await expect(page.getByRole('button', { name: 'Yes, reject' })).toBeVisible();
        }
        await page.waitForLoadState('networkidle');
        await expectAccessible(page);
      });
    }
  }
}

test('every entry of the menu fits, from a phone to a desktop', async ({ page }) => {
  // Spanish has the longest names, and this account has every entry.
  await page.addInitScript(() => {
    localStorage.setItem('sg-lang', 'es');
  });
  await signIn(page, 'lead', '/audit');
  for (const width of [360, 390, 768, 1001, 1024, 1201, 1280, 1366, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const cut = await page.evaluate(() => {
      const links = [...document.querySelectorAll('.menu a')];
      const wide = links.filter((a) => a.scrollWidth > a.clientWidth + 1);
      return [
        ...wide.map((a) => a.textContent),
        ...(document.documentElement.scrollWidth > innerWidth ? ['page'] : []),
      ];
    });
    expect(cut, String(width)).toEqual([]);
  }
});

test('the accepted risk is added up, also as a table and on a phone', async ({ page }) => {
  await signIn(page, 'marco');
  await page.getByRole('link', { name: 'See the accepted risk' }).click();
  await expect(h1(page)).toHaveText(/^\d+(\.5)? points? of accepted risk$/);
  await expect(page.getByRole('img', { name: /Exceptions that applied each week/ })).toBeVisible();
  await expect(page.getByRole('table', { name: /most accepted risk/ })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Show as a table' }).click();
  await expect(page.getByRole('columnheader', { name: 'Critical' })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  await expectAccessible(page);
});
