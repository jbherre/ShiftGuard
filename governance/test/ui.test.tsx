// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import i18n from 'i18next';
import { FullScreenContext } from '@shiftguard/design';
import { linksOf } from '../../ui/src/shared/section.js';
import { setupDom } from '../../packages/design/test/dom.js';
import { memoryBackend, type Memory } from '../src/memory.js';
import { AdoError, type Person } from '../src/ports.js';
import { CONFIG, TEAMS, sampleBackend } from '../src/sample.js';
import { initialize } from '../src/setup.js';
import { App } from '../src/ui/App.js';
import { exportFile } from '../src/transfer.js';
import { NOW, World, draft, ines, laura, marco, report } from './world.js';

setupDom();
const user = userEvent.setup();
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = async (name: string | RegExp) =>
  user.click(await screen.findByRole('button', { name }));
const show = (backend: Memory, as: Person) => {
  backend.become(as);
  const onReady = vi.fn();
  return { ...render(<App backend={backend} now={NOW} onReady={onReady} />), onReady };
};
const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe('setting it up', () => {
  const step = () =>
    within(screen.getByRole('list', { name: 'Steps to start' }))
      .getAllByRole('listitem')
      .find((x) => x.getAttribute('aria-current') === 'step')?.textContent;

  it('goes from an empty repository to the four policies', async () => {
    const b = memoryBackend({ me: laura, teams: TEAMS });
    const { onReady } = show(b, laura);
    await click('Open setup');
    expect(onReady).toHaveBeenCalled();
    const security = await screen.findByLabelText('Team that approves for security');
    expect(step()).toContain('Choose who approves');
    const risk = screen.getByLabelText('Team that accepts the risk');
    await user.selectOptions(security, 'Security');
    await user.selectOptions(risk, 'Security');
    expect(screen.getByRole('alert').textContent).toContain('two different teams');
    expect(button('Review what will be created').matches(':disabled')).toBe(true);
    await user.selectOptions(risk, 'Risk owners');
    await user.selectOptions(screen.getByLabelText('Severity that always stops the build'), 'high');
    await click('Review what will be created');
    expect(b.policiesNow).toEqual([]);
    await click('Create it');
    await screen.findByText('Ready. Exceptions can be requested now.');
    expect(await screen.findAllByText('In place')).toHaveLength(4);
    screen.getByText('High or above');
    expect(step()).toContain('Connect a pipeline');
    expect(b.policiesNow).toHaveLength(4);
  });

  it('says what stopped it and lets the person try again', async () => {
    const b = memoryBackend({ me: laura, teams: TEAMS });
    const { createPolicy } = b;
    b.createPolicy = () => Promise.reject(new AdoError(403, 'Creating a branch policy'));
    show(b, laura);
    await click('Open setup');
    await user.selectOptions(
      await screen.findByLabelText('Team that approves for security'),
      'Security',
    );
    await user.selectOptions(screen.getByLabelText('Team that accepts the risk'), 'Risk owners');
    await click('Review what will be created');
    await click('Create it');
    // The files are there: from here on it is the check that adds the policies.
    expect(await screen.findAllByText('Missing')).toHaveLength(4);
    await click('Create the missing policies');
    expect((await screen.findByRole('alert')).textContent).toContain('permissions');
    b.createPolicy = createPolicy;
    await click('Create the missing policies');
    expect(await screen.findAllByText('In place')).toHaveLength(4);
  });

  it('asks for the repository, and shows a failure with a way out', async () => {
    const b = memoryBackend({ me: laura, teams: TEAMS, repository: false });
    const { me } = b;
    b.me = () => Promise.reject(new Error('Offline'));
    show(b, laura);
    expect((await screen.findByRole('alert')).textContent).toContain('Offline');
    b.me = me;
    await click('Try again');
    await click('Open setup');
    expect(step()).toContain('Create the repository');
    expect(screen.getByRole('link', { name: 'Open Repos' }).getAttribute('href')).toEqual(
      'https://dev.azure.com/contoso/Store/_git',
    );
    await click('I created it');
  });
});

describe('a request, from the finding to the approval', () => {
  it('is written, sent and shown', async () => {
    const w = await World.start();
    show(w.backend, laura);
    await click('Request an exception');
    const search = await screen.findByRole('searchbox');
    await user.type(search, 'zzzz');
    await screen.findByText('No finding matches');
    await user.clear(search);
    const [first] = await screen.findAllByRole('button', { name: /^Request an exception for/ });
    if (first === undefined) throw new Error('No findings');
    await user.click(first);
    await user.click(screen.getByRole('radio', { name: 'Fix pending' }));
    await user.type(screen.getByLabelText('Reason'), 'It arrives with the next release.');
    await user.type(screen.getByLabelText('Who is responsible'), 'Store Team');
    await user.type(screen.getByLabelText('Ticket'), 'https://example.com/7');
    await user.type(screen.getByLabelText('Expires on'), date(3));
    await click('Send request');
    await screen.findByText(/Request sent: EXC-/);
    expect(screen.getByRole('link', { name: 'Open pull request 1' }).getAttribute('href')).toEqual(
      expect.stringContaining('/pullrequest/1'),
    );
    await click('Back to exceptions');
    await screen.findByText('1 exception');
  });

  it('is approved by two people, and then someone asks to revoke it', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    let view = show(w.backend, marco);
    await click(id);
    await user.type(screen.getByLabelText('Comment'), 'The plan is realistic.');
    await click('Approve');
    await screen.findByRole('status', { name: '' });
    view.unmount();
    view = show(w.backend, ines);
    await click(id);
    await user.type(screen.getByLabelText('Comment'), 'Accepted until then.');
    await click('Approve');
    await screen.findByText('Approved. The next scan applies it.');
    await user.type(screen.getByLabelText('Comment'), 'It is already fixed.');
    await click('Revoke exception');
    screen.getByText(`Ask to revoke ${id}? It cannot be undone once it is accepted.`);
    await click(/^Yes/);
    await screen.findByText(/A security approver has to accept it/);
    view.unmount();
    show(w.backend, marco);
    await click(id);
    await user.type(screen.getByLabelText('Comment'), 'Confirmed, it is fixed.');
    await click('Approve');
    await screen.findByText('Accepted. The next scan stops applying it.');
    await click('Audit');
    const table = await screen.findByRole('table', { name: 'Audit' });
    expect(within(table).getAllByRole('row')).toHaveLength(5);
  });

  it('is answered when changes are asked', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    await w.decide(marco, id, 'request-changes', 'Say what protects it now.');
    show(w.backend, laura);
    await click(id);
    expect((await screen.findAllByText('Say what protects it now.')).length).toBeGreaterThan(0);
    await click('Answer and send again');
    const until = await screen.findByLabelText('Expires on');
    await user.clear(until);
    await user.type(until, date(3));
    await click('Send again');
    await screen.findByText(/^Sent again\. Everyone/);
  });

  it('explains when it changed meanwhile', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    show(w.backend, marco);
    await click(id);
    w.backend.become(laura);
    await w.decide(laura, id, 'withdraw');
    w.backend.become(marco);
    await user.type(screen.getByLabelText('Comment'), 'The plan is realistic.');
    await click('Approve');
    expect((await screen.findByRole('alert')).textContent).toContain('Someone changed it');
    expect(screen.getAllByText('Withdrawn').length).toBeGreaterThan(0);
  });
});

it('imports the exceptions of the other mode as new requests', async () => {
  const w = await World.start();
  const id = await w.ask('medium');
  await w.decide(marco, id, 'approve');
  const file = exportFile(await w.as(laura), NOW);
  const [first] = file.exceptions;
  if (first === undefined) throw new Error('Nothing to import');
  const other = (await w.finding('critical')).target;
  const text = JSON.stringify({
    ...file,
    exceptions: [
      first,
      {
        ...first,
        id: 'EXC-2025-0001',
        target: { ...first.target, fingerprint: other.fingerprint },
        draft: { ...first.draft, expires: date(3) },
      },
      { ...first, id: 'EXC-2025-0002', target: { ...first.target, fingerprint: 'f'.repeat(32) } },
    ],
  });
  show(w.backend, laura);
  await click('Setup');
  const input = await screen.findByLabelText('Exported file');
  await user.upload(input, new File(['nope'], 'a.json', { type: 'application/json' }));
  expect((await screen.findByRole('alert')).textContent).toContain('not a file exported');
  await user.upload(input, new File([text], 'b.json', { type: 'application/json' }));
  await screen.findByText(`It already has ${id}`);
  screen.getByText('Its finding is not in the latest reports');
  await click('Request 1 exception');
  await screen.findByText(/^Requested as EXC-/);
  expect((await w.backend.pulls())[0]?.votes).toEqual([]);

  const urls = { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() };
  Object.assign(URL, urls);
  const down = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  await click('Download exceptions');
  expect(down).toHaveBeenCalledOnce();
  expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:x');
  expect(report.findings.length).toBeGreaterThan(0);
});

it('has a local page with a request in every state, in both languages', async () => {
  const backend = await sampleBackend(report, new Date());
  const { unmount } = show(backend, marco);
  const table = await screen.findByRole('table');
  expect(within(table).getAllByRole('row')).toHaveLength(3);
  await click(/^Audit/);
  expect((await screen.findAllByText('Requested changes')).length).toBeGreaterThan(0);
  await click('Setup');
  await screen.findByText('Applies them');
  screen.getByText('It needs task 1.6 or later');
  unmount();
  await i18n.changeLanguage('es');
  show(backend, laura);
  await screen.findByRole('button', { name: 'Solicitar una excepción' });
  await i18n.changeLanguage('en');
});

describe('what can go wrong', () => {
  it('shows what the scan ignores, what could not be read and what skipped the rules', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    w.backend.bypass(1);
    const { runs } = w.backend;
    w.backend.runs = async () => ({ ...(await runs()), errors: ['store-web #7: broken'] });
    show(w.backend, laura);
    await screen.findByText(/store-web #7: broken/);
    await user.click(screen.getByRole('radio', { name: /Waiting for me/ }));
    await screen.findByText('Nothing waits for you');
    await user.click(screen.getByRole('radio', { name: /^All/ }));
    await click(id);
    await screen.findByText(/The scan does not apply it/);
  });

  it('keeps what was written when it is not saved, and says why', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    show(w.backend, marco);
    await click(id);
    w.backend.vote = () => Promise.reject(new AdoError(403, 'Voting'));
    await user.type(screen.getByLabelText('Comment'), 'The plan is realistic.');
    await click('Approve');
    expect((await screen.findByRole('alert')).textContent).toContain('permissions');
    screen.getByDisplayValue('The plan is realistic.');
  });

  it('shows when the history or the audit cannot be read, and when nothing happened', async () => {
    const empty = show((await World.start()).backend, laura);
    await click('Audit');
    await screen.findByText('Nothing has happened yet');
    empty.unmount();
    const w = await World.start();
    const id = await w.ask('critical');
    w.backend.notes = () => Promise.reject(new Error('Offline'));
    show(w.backend, laura);
    await click(id);
    await screen.findByText('Offline');
    await click('Audit');
    expect((await screen.findByRole('alert')).textContent).toContain('Offline');
    await click('Refresh');
  });

  it('explains it when there are no reports, and takes to the request that exists', async () => {
    const b = memoryBackend({ me: laura, teams: TEAMS });
    await initialize(b, CONFIG);
    const none = show(b, laura);
    await click('Findings');
    await screen.findByText('There are no reports yet');
    none.unmount();
    const w = await World.start();
    const id = await w.ask('critical');
    show(w.backend, laura);
    await click('Findings');
    await click(`It has ${id}`);
    await screen.findByText(id);
    await click('Withdraw request');
    await click(/^Yes/);
    expect((await screen.findAllByText('Withdrawn')).length).toBeGreaterThan(0);
  });

  it('keeps the form when sending fails, and stops when the finding or the request changed', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    await w.decide(marco, id, 'request-changes', 'Say what protects it now.');
    const { runs, push } = w.backend;
    w.backend.push = () => Promise.reject(new Error('Offline'));
    show(w.backend, laura);
    await click(id);
    await click('Answer and send again');
    const until = await screen.findByLabelText('Expires on');
    await user.clear(until);
    await user.type(until, date(3));
    await click('Send again');
    expect((await screen.findByRole('alert')).textContent).toContain('Offline');
    screen.getByDisplayValue(draft.reason);
    w.backend.push = push;
    // The pipeline ran again without the finding.
    w.backend.runs = () => Promise.resolve({ runs: [], errors: [] });
    await click('Refresh');
    await screen.findByRole('button', { name: `See ${id}` });
    await click(`See ${id}`);
    await screen.findByText('It is not in the reports of this repository.');
    w.backend.runs = runs;
    await click('Refresh');
    await click('Findings');
    const [ask] = await screen.findAllByRole('button', { name: /^Request an exception for/ });
    if (ask === undefined) throw new Error('No findings');
    await user.click(ask);
    w.backend.runs = () => Promise.resolve({ runs: [], errors: [] });
    await click('Refresh');
    await screen.findByText('The finding is no longer open, so there is no risk to accept.');
  });

  it('says when the severity changed after the request', async () => {
    const w = await World.start();
    const id = await w.ask('medium');
    const { target } = await w.finding('medium');
    const { runs } = w.backend;
    w.backend.runs = async () => {
      const all = structuredClone(await runs());
      for (const f of all.runs[0]?.report.findings ?? []) {
        if (f.fingerprint === target.fingerprint) f.severity = 'critical';
      }
      return all;
    };
    show(w.backend, marco);
    await click(id);
    await screen.findByText(/Its severity went from Medium to Critical/);
    await user.type(screen.getByLabelText('Comment'), 'The plan is realistic.');
    await click('Approve');
    expect((await screen.findByRole('alert')).textContent).toContain('severity');
    expect((await w.backend.pull(1)).votes).toEqual([]);
  });

  it('lists requests whose finding is gone, and says which imports failed', async () => {
    const w = await World.start();
    const id = await w.ask('medium');
    await w.decide(marco, id, 'approve');
    const [first] = exportFile(await w.as(laura), NOW).exceptions;
    if (first === undefined) throw new Error('Nothing to import');
    const other = (await w.finding('critical')).target;
    const late = {
      ...first,
      id: 'EXC-2025-0001',
      draft: { ...first.draft, expires: '2020-01-01' },
    };
    const text = JSON.stringify({
      ...{ schemaVersion: 1, exportedAt: NOW.toISOString(), from: 'aws' },
      exceptions: [{ ...late, target: { ...late.target, fingerprint: other.fingerprint } }],
    });
    show(w.backend, laura);
    await click('Setup');
    const input = await screen.findByLabelText('Exported file');
    await user.upload(input, new File([text], 'b.json', { type: 'application/json' }));
    await click('Request 1 exception');
    await screen.findByText(/The end date has already passed/);
    await user.click(screen.getByRole('button', { name: 'Exceptions' }));
    w.backend.runs = () => Promise.resolve({ runs: [], errors: [] });
    await click('Refresh');
    await screen.findByText(/^store-api, Fix pending/);
    w.backend.pulls = () => Promise.reject(new AdoError(500, 'Listing pull requests'));
    await click('Refresh');
    // What was read before stays on the page.
    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 500');
    screen.getByText(id);
  });
});

describe('inside the section of Azure DevOps', () => {
  const inSection = async (on: boolean) => {
    const w = await World.start();
    const open = vi.fn();
    const links = linksOf('https://dev.azure.com/contoso', 'Store', 'jcbherre', open);
    w.backend.become(laura);
    render(
      <FullScreenContext value={{ on, toggle: vi.fn() }}>
        <App backend={w.backend} now={NOW} section={{ links, opened: 'findings' }} />
      </FullScreenContext>,
    );
    await screen.findByRole('searchbox');
    return { open, links };
  };
  const follow = (name: string) => user.click(screen.getByRole('link', { name }));

  it('changes in place in full screen, except to the overview', async () => {
    const { open, links } = await inSection(true);
    await follow('Setup');
    await screen.findByRole('heading', { level: 1, name: 'Setup' });
    expect(open).not.toHaveBeenCalled();
    await follow('Overview');
    expect(open).toHaveBeenCalledExactlyOnceWith(links.hrefs.overview);
  });

  it('opens the page of each entry while the menu of Azure DevOps can be seen', async () => {
    const { open, links } = await inSection(false);
    await follow('Audit');
    expect(open).toHaveBeenCalledExactlyOnceWith(links.hrefs.audit);
    await follow('Findings');
    expect(open).toHaveBeenCalledTimes(1);
  });
});
