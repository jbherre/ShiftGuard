// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { gateCells, planFixes, type PlanFinding } from '@shiftguard/core/fixes';
import {
  Drawer,
  Due,
  FilterBar,
  FindingBody,
  FindingsTable,
  FixGroups,
  FixLanes,
  History,
  Instrument,
  LaneName,
  Loading,
  MiniGate,
  NO_FILTERS,
  ResultCount,
  Roll,
  SeverityCounts,
  StateBox,
  TimeToFixChart,
  TipLayer,
  Trend,
  isFiltered,
  usePlan,
  type Filters,
  type FindingView,
  type Lane,
} from '../src/index.js';
import { setupDom } from './dom.js';

setupDom();

const django = (n: number, severity: PlanFinding['severity']): PlanFinding => ({
  fingerprint: `d${String(n)}`,
  tool: 'trivy',
  ruleId: `CVE-${String(n)}`,
  title: `Django: problem ${String(n)}`,
  severity,
  file: 'requirements.txt',
  packageName: 'Django',
  installedVersion: '2.2.0',
  fixedVersion: '2.2.4',
});
const config: PlanFinding = {
  fingerprint: 'c1',
  tool: 'checkov',
  ruleId: 'CKV_1',
  title: 'Bucket is public',
  severity: 'high',
  file: 'main.tf',
};
const noFix: PlanFinding = {
  ...django(9, 'low'),
  packageName: 'left',
  installedVersion: '1.0.0',
  fixedVersion: undefined,
};
const findings = [django(1, 'critical'), django(2, 'medium'), config, noFix];
const blocks = (f: PlanFinding) => f.severity === 'critical' || f.severity === 'high';
const fixes = planFixes(findings, blocks);
const laneOf = (id: string, list: PlanFinding[]): Lane => ({
  id,
  label: id,
  sub: '2 rules',
  ...gateCells(list, blocks, fixes),
  blocking: list.filter(blocks).length,
  total: list.length,
});
const lanes = [
  laneOf('requirements.txt', [django(1, 'critical'), django(2, 'medium'), noFix]),
  laneOf('main.tf', [config]),
];

function Gate(props: { onOpen: (id: string) => void }): ReactElement {
  const plan = usePlan();
  return (
    <Instrument
      lanes={lanes}
      fixes={fixes}
      plan={plan}
      help="helpFiles"
      entrance="test"
      name={(l) => <LaneName lane={l} />}
      onOpen={(c) => {
        props.onOpen(c.id);
      }}
      legend={null}
    />
  );
}

describe('the gate and its plan', () => {
  it('opens a lane when its fix is marked, and says it', async () => {
    const user = userEvent.setup();
    const { container } = render(<Gate onOpen={vi.fn()} />);
    expect(screen.getAllByText('Stopped')).toHaveLength(2);
    // The package without a published version is not offered: marking it would do nothing.
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);

    await user.click(screen.getByRole('checkbox', { name: /Upgrade Django/ }));
    expect(screen.getAllByText('Stopped')).toHaveLength(1);
    expect(screen.getByText('Passes with warnings')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('requirements.txt would open');
    expect(container.querySelectorAll('.gone')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Unmark' }));
    expect(screen.getAllByText('Stopped')).toHaveLength(2);
    expect(screen.getByText('Nothing marked yet.')).toBeTruthy();
  });

  it('opens a finding from its cell and lights the ones of its fix', () => {
    const onOpen = vi.fn();
    const { container } = render(<Gate onOpen={onOpen} />);
    const cell = container.querySelector('[data-id="d1"]');
    if (cell === null) throw new Error('no cell');
    fireEvent.click(cell);
    expect(onOpen).toHaveBeenCalledWith('d1');
    fireEvent.pointerOver(cell);
    expect(container.querySelectorAll('.cells .on')).toHaveLength(2);
    expect(cell.getAttribute('data-tip')).toContain('Upgrade Django: closes 2');
  });

  it('shows one lane per fix for a single pipeline', async () => {
    const all = laneOf('api', findings);
    function One(): ReactElement {
      const plan = usePlan();
      return <FixLanes lane={all} fixes={fixes} plan={plan} entrance="one" onOpen={vi.fn()} />;
    }
    render(<One />);
    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox');
    expect(boxes).toHaveLength(3);
    expect(boxes.filter((b) => b.disabled)).toHaveLength(1);
    await userEvent.click(screen.getByRole('checkbox', { name: /Fix main.tf/ }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Fix main.tf/ }).checked).toBe(
      true,
    );
  });
});

const view = (patch: Partial<FindingView> = {}): FindingView => ({
  id: 'acme/Shop/1~abc',
  severity: 'critical',
  status: 'active',
  blocks: true,
  tool: 'trivy',
  ruleId: 'CVE-1',
  title: 'Django: SQL injection',
  file: 'requirements.txt',
  startLine: 2,
  packageName: 'Django',
  installedVersion: '2.2.0',
  fixedVersion: '2.2.4, 3.0.1, 3.1b1',
  ...patch,
});

describe('finding panel', () => {
  it('names the smallest upgrade first and the one that closes the group', () => {
    const fix = { ...fixes[0], closes: 2, total: 2, to: '3.0.1' } as (typeof fixes)[number];
    render(<FindingBody finding={view()} details={{ fix, score: 9.8, cwe: ['CWE-89'] }} />);
    expect(screen.getByText('Upgrade Django from 2.2.0 to 2.2.4')).toBeTruthy();
    expect(screen.getByText(/Also fixed in 3.0.1 and 3.1b1/)).toBeTruthy();
    expect(screen.getByText(/Upgrade to 3.0.1 and you close 2 of 2/)).toBeTruthy();
    expect(screen.getByText('abc')).toBeTruthy();
    expect(screen.getByText('9.8')).toBeTruthy();
  });

  it.each([
    [{ fixedVersion: undefined }, 'There is no fixed version yet'],
    [{ installedVersion: undefined }, 'Upgrade Django to 2.2.4'],
    [{ packageName: undefined, tool: 'gitleaks', file: '.env' }, /Revoke the secret/],
    [{ packageName: undefined, tool: 'opengrep', file: 'a.ts' }, 'Fix the code in a.ts'],
    [{ packageName: undefined, tool: 'checkov', file: 'a.tf' }, /Fix the configuration/],
  ])('explains how to fix %j', (patch, text) => {
    render(<FindingBody finding={view(patch)} details={{}} />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('only links to https and never renders markup from a report', () => {
    const { container, rerender } = render(
      <FindingBody
        finding={view({ title: '<img src=x onerror=alert(1)>', status: 'suppressed' })}
        details={{ helpUri: 'http://insecure.example.test', description: '<b>bold</b>' }}
      />,
    );
    expect(container.querySelector('img, b, a')).toBeNull();
    rerender(
      <FindingBody
        finding={view({ status: 'fixed', fixedAt: '2026-12-01' })}
        details={{ helpUri: 'https://avd.example.test/1' }}
      />,
    );
    expect(screen.getByRole('link').getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.queryByText('How to fix it')).toBeNull();
  });
});

describe('drawer', () => {
  function Panel(): ReactElement {
    const [index, setIndex] = useState(0);
    const [open, setOpen] = useState(true);
    return (
      <Drawer
        open={open}
        label="Finding"
        title={`Rule ${String(index)}`}
        position={{
          index,
          total: 2,
          onMove: (step) => {
            setIndex(index + step);
          },
        }}
        onClose={() => {
          setOpen(false);
        }}
      >
        <p>body {index}</p>
      </Drawer>
    );
  }

  it('moves with J and K, stops at the ends and keeps its content while it closes', async () => {
    const user = userEvent.setup();
    render(<Panel />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Previous' }).disabled).toBe(true);
    await user.keyboard('k');
    expect(screen.getByText('body 0')).toBeTruthy();
    await user.keyboard('j');
    expect(screen.getByText('2 of 2')).toBeTruthy();
    await user.keyboard('j');
    expect(screen.getByText('body 1')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByText('body 0')).toBeTruthy();
    const dialog = screen.getByRole<HTMLDialogElement>('dialog');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(dialog.open).toBe(false);
    expect(dialog.textContent).toContain('body 0');
  });

  it('closes from the backdrop', () => {
    render(<Panel />);
    const dialog = screen.getByRole<HTMLDialogElement>('dialog');
    fireEvent.click(screen.getByText('body 0'));
    expect(dialog.open).toBe(true);
    fireEvent.click(dialog);
    expect(dialog.open).toBe(false);
  });
});

describe('lists', () => {
  const now = new Date(2026, 11, 21, 12);
  it.each([
    [{ dueAt: '2026-12-19' }, 'Overdue by 2 days'],
    [{ dueAt: '2026-12-21' }, 'Due today'],
    [{ dueAt: '2026-12-22' }, '1 day left'],
    [{}, 'No due date'],
    [{ status: 'fixed', fixedAt: '2026-12-01' }, 'Fixed on Dec 1, 2026'],
    [{ status: 'fixed' }, 'Fixed'],
    [{ status: 'suppressed', exceptionUntil: '2027-01-02' }, 'Exception until Jan 2, 2027'],
    [{ status: 'suppressed' }, 'With an exception'],
  ] as [Partial<FindingView>, string][])('says when %j is due', (patch, text) => {
    const { container } = render(<Due finding={view(patch)} now={now} />);
    expect(container.textContent).toBe(text);
  });

  it('shows findings flat with every column', () => {
    render(
      <FindingsTable
        label="All"
        repository
        due
        open={(f, title) => <a href={`#${f.id}`}>{title}</a>}
        findings={[
          view({ repository: 'api', introduced: true, codeUrl: 'https://example.test/code' }),
          view({ id: 'b', status: 'suppressed', file: undefined }),
        ]}
      />,
    );
    const [, first] = screen.getAllByRole('row');
    expect(first?.textContent).toContain('SQL injection');
    expect(first?.textContent).toContain('New');
    expect(first?.textContent).toContain('requirements.txt:2');
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
    const code = screen.getByRole<HTMLAnchorElement>('link', { name: /open the code/ });
    expect(code.href).toBe('https://example.test/code');
  });

  it('groups by fix and says when it does not show them all', () => {
    const bySeverity = { critical: 1, high: 0, medium: 1, low: 0, info: 0 };
    const group = { total: 40, blocking: 1, bySeverity, items: [view({ repository: 'api' })] };
    render(
      <FixGroups
        repository
        open={(_f, title) => title}
        groups={fixes.map((fix, i) => ({ ...group, fix, blocking: i === 0 ? 1 : 0 }))}
      />,
    );
    expect(screen.getAllByRole('group')).toHaveLength(3);
    expect(screen.getByText('Stops 1')).toBeTruthy();
    expect(screen.getAllByText('Warnings only')).toHaveLength(2);
    expect(screen.getAllByText(/Showing the 1 most severe/)).toHaveLength(3);
  });

  it('filters while typing and by each control', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Bar(): ReactElement {
      const [value, setValue] = useState<Filters>(NO_FILTERS);
      return (
        <>
          <FilterBar
            value={value}
            tools={['trivy']}
            repositories={[{ id: 'p1', name: 'api' }]}
            statuses={['active', 'all']}
            onChange={(patch) => {
              onChange(patch);
              setValue({ ...value, ...patch });
            }}
          />
          <ResultCount
            total={3}
            blocking={1}
            filtered={isFiltered(value)}
            onClear={() => {
              setValue(NO_FILTERS);
            }}
          />
        </>
      );
    }
    render(<Bar />);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    const search = screen.getByRole<HTMLInputElement>('searchbox');
    await user.type(search, 'dj ');
    expect(search.value).toBe('dj ');
    expect(onChange).toHaveBeenLastCalledWith({ q: 'dj' });
    await user.click(screen.getByRole('checkbox', { name: 'High' }));
    await user.click(screen.getByRole('checkbox', { name: 'Critical' }));
    expect(onChange).toHaveBeenLastCalledWith({ severity: ['critical', 'high'] });
    await user.selectOptions(screen.getByLabelText('Repository'), 'api');
    expect(onChange).toHaveBeenLastCalledWith({ repository: 'p1' });
    await user.selectOptions(screen.getByLabelText('Tool'), 'Trivy');
    await user.selectOptions(screen.getByLabelText('Status'), 'All');
    await user.selectOptions(screen.getByLabelText('Group by'), 'Not grouped');
    expect(onChange).toHaveBeenLastCalledWith({ group: 'none' });
    expect(screen.getByRole('status').textContent).toBe('3 findings, 1 stops a build');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(search.value).toBe('');
  });
});

describe('charts', () => {
  const zero = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  const points = ['2026-12-19', '2026-12-20', '2026-12-21'].map((day, i) => ({
    day,
    counts: { ...zero, critical: i, high: 3 - i, medium: 8, low: i },
  }));

  it('draws the trend and gives the same numbers as a table', async () => {
    const { container } = render(<Trend points={points} title="Last 30 days" />);
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('from 3 to 3');
    expect(container.querySelectorAll('.day')).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: 'Show as a table' }));
    const [, latest] = screen.getAllByRole('row');
    expect(within(latest ?? document.body).getAllByRole('cell')[0]?.textContent).toBe(
      'Dec 21, 2026',
    );
  });

  it('says it when there is nothing to draw', () => {
    render(<Trend points={[]} title="Last 30 days" />);
    expect(screen.getByText('No scans in this period.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('marks the severities that take longer than their target', () => {
    const { container } = render(
      <TimeToFixChart
        days={30}
        times={{ critical: { fixed: 2, meanDays: 3.04, p90Days: 5 }, medium: { fixed: 1, meanDays: 104, p90Days: 104 } }}
      />,
    );
    expect(container.querySelectorAll('.late')).toHaveLength(1);
    expect(screen.getByText('3 days')).toBeTruthy();
    expect(screen.getAllByText('None fixed')).toHaveLength(2);
  });

  it('shows the latest scans and the gate in a row', () => {
    const scan = { label: '7', at: '2026-12-21T10:00:00Z' };
    const { container } = render(
      <>
        <History
          scans={[
            { ...scan, id: '1', blocking: 2, failed: true },
            { ...scan, id: '2', blocking: 0, failed: false },
          ]}
        />
        <MiniGate counts={{ ...zero, high: 2, low: 3 }} blocking={2} threshold="high" max={5} />
        <MiniGate counts={{ ...zero, low: 3 }} blocking={0} threshold="none" max={5} />
        <MiniGate counts={zero} blocking={0} threshold="high" max={5} />
        <SeverityCounts counts={{ ...zero, high: 2 }} />
      </>,
    );
    expect(container.querySelectorAll('.hist .bad')).toHaveLength(1);
    expect(screen.getAllByRole('img').map((e) => e.getAttribute('aria-label'))).toEqual([
      '2 stop the build, 3 pass with a warning',
      '0 stop the build, 3 pass with a warning',
    ]);
    expect(screen.getByText('No findings')).toBeTruthy();
    expect(screen.getByText('2 high')).toBeTruthy();
  });

  it('shows the new number at once', () => {
    const { container, rerender } = render(<Roll value={4} />);
    rerender(<Roll value={2} />);
    expect(container.querySelector('.roll-now')?.textContent).toBe('2');
  });
});

describe('page pieces', () => {
  it('announces loading and errors', () => {
    render(
      <>
        <Loading />
        <StateBox alert icon="warn" title="Failed" action={<button type="button">Retry</button>}>
          Why
        </StateBox>
      </>,
    );
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    expect(screen.getByRole('alert').textContent).toBe('FailedWhyRetry');
  });

  it('shows the tooltip as text, never as markup', () => {
    render(
      <>
        <span data-tip={'<i>a</i>\nsecond'}>here</span>
        <TipLayer />
      </>,
    );
    const tip = document.getElementById('tip');
    fireEvent.pointerMove(screen.getByText('here'));
    expect(tip?.hidden).toBe(false);
    expect(tip?.textContent).toBe('<i>a</i>second');
    fireEvent.pointerMove(document.body);
    expect(tip?.hidden).toBe(true);
  });
});
