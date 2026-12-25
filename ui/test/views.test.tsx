// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NO_FILTERS } from '@shiftguard/design';
import { setupDom } from '../../packages/design/test/dom.js';
import { BuildView } from '../src/build-tab/BuildView.js';
import { HubView } from '../src/hub/HubView.js';
import { groupByPipeline, type PipelineRun } from '../src/shared/hub.js';
import { parseReport, type Report } from '../src/shared/report.js';
import { SAMPLE_LINKS } from '../src/shared/section.js';
import {
  buildLanes,
  filterFindings,
  groupFindings,
  isDarkColor,
  simulatedLanes,
} from '../src/shared/view.js';

setupDom();

const report = parseReport(
  readFileSync(join(import.meta.dirname, '../public/sample-report.json'), 'utf8'),
);
const run = (id: number, patch: Partial<Report> = {}): PipelineRun => ({
  definitionId: id,
  definitionName: `pipe-${String(id)}`,
  buildId: id,
  buildNumber: `2026.${String(id)}`,
  branch: 'main',
  finishTime: '2026-12-21T10:00:00Z',
  url: 'https://dev.azure.com/example',
  report: { ...report, ...patch },
});
const failedTool = {
  name: 'checkov',
  status: 'failed' as const,
  durationMs: 1,
  findings: 0,
  error: 'timeout',
};

describe('from a report to the gate', () => {
  it('counts the same blocking findings as the task did', () => {
    const { lanes, fixes } = buildLanes(report, (n) => `${String(n)} rules`);
    expect(lanes.reduce((n, l) => n + l.blocking, 0)).toBe(report.gate.blocking);
    expect(lanes.reduce((n, l) => n + l.total, 0)).toBe(report.summary.active);
    expect(lanes[0]).toMatchObject({ label: 'app/requirements.txt', sub: '75 rules' });
    expect(fixes[0]?.name).toBe('Django');
  });

  it('groups what the filters leave, with advice over everything', () => {
    const high = filterFindings(report, { ...NO_FILTERS, severity: ['critical'], tool: 'trivy' });
    const groups = groupFindings(report, high);
    expect(groups.flatMap((g) => g.items)).toHaveLength(high.length);
    const django = groups.find((g) => g.fix.name === 'Django');
    expect(django?.total).toBeLessThan(django?.fix.total ?? 0);
    expect(filterFindings(report, { ...NO_FILTERS, status: 'suppressed' })).toHaveLength(1);
  });

  it('moves the post in the simulator, and keeps a failed scanner closed', () => {
    const pipelines = groupByPipeline([run(1), run(2, { tools: [failedTool] })]);
    const none = simulatedLanes(pipelines, { threshold: 'none', scope: 'all' });
    expect(none.map((l) => l.blocking)).toEqual([0, 0]);
    expect(none.map((l) => l.scannerFailed)).toEqual([false, true]);
    expect(simulatedLanes(pipelines, undefined)[0]?.blocking).toBe(report.gate.blocking);
  });

  it('reads the Azure DevOps theme from its background', () => {
    expect(isDarkColor('rgba(32, 31, 30, 1)')).toBe(true);
    expect(isDarkColor(' #1b1a19')).toBe(true);
    expect(isDarkColor('rgb(255,255,255)')).toBe(false);
    expect(isDarkColor('')).toBe(false);
  });
});

describe('build tab', () => {
  it('opens a finding, and says where an exception is requested', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<BuildView report={report} links={SAMPLE_LINKS} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      '52 findings stop this build',
    );
    await user.click(screen.getByRole('button', { name: /SQL injection possibility in key/ }));
    expect(screen.getByText('Upgrade Django from 2.2.0 to 2.2.4')).toBeTruthy();
    expect(screen.getByText(/approve it in the central registry/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Request it' })).toBeNull();
    rerender(<BuildView report={report} links={SAMPLE_LINKS} governance />);
    expect(screen.getByRole('link', { name: 'Request it' }).getAttribute('href')).toBe(
      SAMPLE_LINKS.hrefs.findings,
    );
    await user.keyboard('j');
    expect(screen.getByText('2 of 130')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close' }));
  });

  it('shows who approved an exception and until when', async () => {
    const user = userEvent.setup();
    render(<BuildView report={report} />);
    await user.selectOptions(screen.getByLabelText('Status'), 'With an exception');
    await user.selectOptions(screen.getByLabelText('Group by'), 'Not grouped');
    const table = screen.getByRole('table', { name: 'Findings of this build' });
    const open = table.querySelector('button');
    if (open === null) throw new Error('no finding');
    await user.click(open);
    expect(screen.getByText('Approved by')).toBeTruthy();
    expect(screen.queryByText('Request an exception')).toBeNull();
  });

  it('filters from the totals and clears', async () => {
    const user = userEvent.setup();
    render(<BuildView report={report} />);
    await user.click(screen.getByRole('button', { name: '9 critical' }));
    expect(screen.getByText('9 findings, 9 stop a build')).toBeTruthy();
    await user.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByText('No finding matches')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('130 findings, 52 stop a build')).toBeTruthy();
  });

  it('says a scanner failed and what the pull request added', () => {
    render(
      <BuildView
        report={{
          ...report,
          tools: [failedTool, { name: 'opengrep', status: 'skipped', durationMs: 0, findings: 0 }],
          findings: [],
          exceptions: [],
          warnings: ['Something to know'],
          summary: { ...report.summary, active: 0, excluded: 2 },
          gate: { ...report.gate, blocking: 0, scope: 'new' },
          comparison: {
            baseline: { buildId: 1, branch: 'main', generatedAt: '2026-12-01' },
            new: 3,
            newBlocking: 1,
            fixed: 2,
          },
        }}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('timeout');
    expect(screen.getByText('Against main: 3 new, 2 fixed')).toBeTruthy();
    expect(screen.getByText('Something to know')).toBeTruthy();
    expect(screen.getByText('skipped, nothing to scan')).toBeTruthy();
    // The gate is closed: "passes" would be false even with zero findings.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('is stopped because');
  });
});

describe('hub', () => {
  const props = { errors: [], pinned: { trivy: '99.0.0', gitleaks: '8.0.0' }, onRefresh: vi.fn() };
  const pipelines = groupByPipeline([run(1), run(2, { findings: [] })]);

  it('asks before queuing a scan, and says how it went', async () => {
    const user = userEvent.setup();
    const onQueue = vi
      .fn<(id: number) => Promise<string | undefined>>()
      .mockResolvedValueOnce('https://dev.azure.com/example/run')
      .mockRejectedValueOnce(new Error('no permission'));
    render(<HubView {...props} pipelines={pipelines} onQueue={onQueue} />);
    await user.click(screen.getByRole('button', { name: 'Scan now: pipe-1' }));
    expect(onQueue).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Queue' }));
    expect(onQueue).toHaveBeenCalledWith(1);
    await waitFor(() => screen.getByRole('link', { name: 'Queued, open the run' }));
    await user.click(screen.getByRole('button', { name: 'Scan now: pipe-2' }));
    await user.click(screen.getByRole('button', { name: 'Queue' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('no permission');
    });
    await user.click(screen.getByRole('button', { name: 'Scan now: pipe-2' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onQueue).toHaveBeenCalledTimes(2);
  });

  it('compares another policy with today', async () => {
    const user = userEvent.setup();
    const errors = ['a', 'b', 'c', 'd'];
    render(<HubView {...props} errors={errors} pipelines={pipelines} onQueue={vi.fn()} />);
    expect(screen.getByText(/1 of 2 pipelines would be stopped/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Never stop' }));
    expect(screen.getByText(/0 of 2 pipelines would be stopped/)).toBeTruthy();
    expect(screen.getByText(/, 1 fewer than today/)).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: /Only new findings/ }));
    expect(screen.getByText(/2 reports have no comparison/)).toBeTruthy();
    expect(screen.getByText(/and 1 more/)).toBeTruthy();
    expect(screen.getByText('Update: pipe-1 and pipe-2')).toBeTruthy();
    expect(screen.getByText('Not run')).toBeTruthy();
  });
});
