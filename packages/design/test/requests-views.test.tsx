// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  ApprovalSteps,
  AuditTable,
  CopyBlock,
  DecisionPanel,
  Done,
  DraftFacts,
  EMPTY_DRAFT,
  RequestForm,
  RequestHistory,
  RequestViews,
  RequestsTable,
  dayFrom,
  stepsOf,
  type Decision,
  type RequestChange,
  type RequestPhase,
  type RequestRow,
  type TypeOption,
} from '../src/index.js';
import { setupDom } from './dom.js';

setupDom();

const now = new Date('2026-12-25T12:00:00Z');
const row = (id: string, phase: RequestPhase, daysLeft: number, mine = false): RequestRow => ({
  id,
  phase,
  daysLeft,
  mine,
  type: 'remediation-pending',
  expires: '2027-01-10',
  requester: 'laura@example.com',
  waitsForMe: false,
  target: {
    repository: 'contoso/Store/web',
    pipeline: 'contoso/Store/1',
    fingerprint: 'a'.repeat(32),
    tool: 'trivy',
    ruleId: 'CVE-1',
    title: 'Problem',
    severity: 'high',
  },
});
const change = (over: Partial<RequestChange>): RequestChange => ({
  requestId: 'EXC-2026-0001',
  seq: 1,
  at: '2026-12-20T10:00:00Z',
  by: 'laura@example.com',
  roles: ['Developer'],
  action: 'submit',
  to: 'pending-security',
  ...over,
});
const link = (id: string, title: React.ReactNode) => <a href={`#${id}`}>{title}</a>;

describe('lists of requests', () => {
  it('count down only what is approved', () => {
    render(
      <RequestsTable
        label="Exceptions"
        open={link}
        repository={(id) => id.split('/').at(-1) ?? id}
        rows={[
          row('EXC-1', 'approved', 16),
          row('EXC-2', 'expiring-soon', 0, true),
          row('EXC-3', 'pending-risk', 16),
          row('EXC-4', 'expired', -3),
        ]}
      />,
    );
    const text = screen.getAllByRole('row').map((r) => r.textContent);
    expect(text[1]).toContain('16 days left');
    expect(text[1]).toContain('web, Fix pending');
    expect(text[2]).toContain('laura@example.com (you)');
    expect(text[2]).toContain('Today is its last day');
    expect(text[3]).toContain('Requested date');
    expect(text[4]).not.toContain('days');
  });

  it('change the view', async () => {
    const onChange = vi.fn();
    render(
      <RequestViews value="all" counts={{ waiting: 2, mine: 0, all: 5 }} onChange={onChange} />,
    );
    await userEvent.click(screen.getByRole('radio', { name: /Waiting for me/ }));
    expect(onChange).toHaveBeenCalledWith('waiting');
  });

  it('show the audit with who, in which role and what changed', () => {
    render(
      <AuditTable
        open={link}
        events={[
          change({
            seq: 2,
            by: 'marco@example.com',
            roles: ['SecurityApprover', 'Admin'],
            action: 'approve',
            from: 'pending-security',
            to: 'approved',
            comment: 'Checked with the team.',
          }),
          change({}),
        ]}
      />,
    );
    const [, first] = screen.getAllByRole('row');
    expect(first?.textContent).toContain('Security approver and Administrator');
    expect(first?.textContent).toContain('Waiting for security to Approved');
    expect(first?.textContent).toContain('Checked with the team.');
  });
});

describe('one request', () => {
  it('shows the answers, and links only to https', () => {
    const plan = { reason: 'Because of the plan.', owner: 'Team', expires: '2027-01-10' };
    const { rerender } = render(
      <DraftFacts draft={{ type: 'remediation-pending', ...plan, ticket: 'https://example.com/7' }} />,
    );
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://example.com/7');
    expect(screen.getByText('Jan 10, 2027')).toBeTruthy();
    rerender(
      <DraftFacts draft={{ type: 'remediation-pending', ...plan, ticket: 'http://example.com/7' }} />,
    );
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows who approved, whose turn it is and who rejected', () => {
    const stages = [
      { stage: 'security', by: 'marco@example.com', at: '2026-12-21T10:00:00Z' },
      { stage: 'risk' },
    ] as const;
    const common = { requester: 'laura@example.com', mine: true, createdAt: '2026-12-20T10:00:00Z' };
    const { rerender } = render(
      <ApprovalSteps {...common} yours fresh steps={stepsOf('pending-risk', stages)} />,
    );
    expect(screen.getByText('It is your turn')).toBeTruthy();
    expect(screen.getByText(/marco@example.com, Dec 21, 2026/)).toBeTruthy();
    const steps = (phase: RequestPhase, events: RequestChange[] = []) => {
      rerender(
        <ApprovalSteps {...common} mine={false} yours={false} steps={stepsOf(phase, stages, events)} />,
      );
    };
    steps('pending-risk');
    expect(screen.getByText('Not decided yet')).toBeTruthy();
    steps('withdrawn');
    expect(screen.getByText('It was not needed')).toBeTruthy();
    steps('changes-requested');
    expect(screen.getAllByText('When it is sent again')).toHaveLength(2);
    steps('rejected', [change({ action: 'reject', by: 'ines@example.com', to: 'rejected' })]);
    expect(screen.getByText(/Rejected, ines@example.com/)).toBeTruthy();
  });

  it('tells the history with the comments', () => {
    render(
      <RequestHistory
        events={[change({}), change({ seq: 2, action: 'reject', to: 'rejected', comment: 'No.' })]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[1] ?? document.body).getByText('No.')).toBeTruthy();
  });

  it('says whether the text was copied', async () => {
    const user = userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, 'writeText');
    render(<CopyBlock text="exceptions:" label="shiftguard.yml" />);
    copy.mockRejectedValueOnce(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'Copy YAML' }));
    expect(await screen.findByText(/Could not copy/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Copy YAML' }));
    expect(await screen.findByText('Copied')).toBeTruthy();
    expect(copy).toHaveBeenLastCalledWith('exceptions:');
  });

  it('gives the focus to what was done', () => {
    render(<Done>Rejected.</Done>);
    expect(document.activeElement).toBe(screen.getByRole('status'));
  });
});

describe('deciding', () => {
  const setup = (actions: Decision[], more: { pending?: boolean; blocked?: string } = {}) => {
    const onDecide = vi.fn();
    const panel = (list: Decision[], pending = more.pending ?? false) => (
      <DecisionPanel
        id="EXC-2026-0001"
        actions={list}
        pending={pending}
        blocked={more.blocked}
        onDecide={onDecide}
      />
    );
    const { rerender } = render(panel(actions));
    return {
      onDecide,
      user: userEvent.setup(),
      show: (list: Decision[], pending?: boolean) => {
        rerender(panel(list, pending));
      },
    };
  };

  it('needs a comment, next to the field', async () => {
    const { onDecide, user } = setup(['approve', 'reject']);
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const field = screen.getByLabelText('Comment');
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('This field is required.')).toBeTruthy();
    await user.type(field, 'Short');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    await user.type(field, ' but now enough ');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(onDecide).toHaveBeenCalledExactlyOnceWith('approve', 'Short but now enough');
  });

  it('asks again before what cannot be undone, and stops if it changed', async () => {
    const { onDecide, user, show } = setup(['approve', 'reject']);
    await user.type(screen.getByLabelText('Comment'), 'There is a fix already.');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const question = screen.getByRole('group', { name: /Reject EXC-2026-0001\?/ });
    expect(document.activeElement).toBe(question);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onDecide).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    show(['approve']);
    expect(screen.queryByRole('button', { name: 'Yes, reject' })).toBeNull();
    show(['approve', 'reject'], true);
    await user.click(screen.getByRole('button', { name: 'Sending…' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onDecide).not.toHaveBeenCalled();
    show(['approve', 'reject'], false);
    await user.click(screen.getByRole('button', { name: 'Yes, reject' }));
    expect(onDecide).toHaveBeenCalledExactlyOnceWith('reject', 'There is a fix already.');
  });

  it('withdraws without a comment', async () => {
    const { onDecide, user } = setup(['withdraw']);
    expect(screen.getByText(/^Optional/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Withdraw request' }));
    await user.click(screen.getByRole('button', { name: 'Yes, withdraw' }));
    expect(onDecide).toHaveBeenCalledExactlyOnceWith('withdraw', undefined);
  });

  it('explains why nothing can be decided', () => {
    setup(['approve'], { blocked: 'Sample data' });
    expect(screen.getByText('Sample data')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled).toBe(true);
  });
});

describe('the form', () => {
  const types: TypeOption[] = [
    { type: 'false-positive', maxDays: 365, stages: ['security'] },
    { type: 'remediation-pending', maxDays: 30, stages: ['security', 'risk'] },
    { type: 'risk-acceptance', maxDays: 90, stages: ['security', 'risk'] },
  ];
  const setup = (over: Partial<Parameters<typeof RequestForm>[0]> = {}) => {
    const onSend = vi.fn();
    const onChange = vi.fn();
    const props = {
      ...{ types, initial: EMPTY_DRAFT, sendLabel: 'Send', pending: false, now, onSend, onChange },
      ...over,
    };
    const { rerender } = render(<RequestForm {...props} />);
    return {
      ...{ onSend, onChange, user: userEvent.setup() },
      show: (more: Partial<typeof props>) => {
        rerender(<RequestForm {...props} {...more} />);
      },
    };
  };
  const send = () => screen.getByRole('button', { name: 'Send' });

  it('explains each type before choosing, and asks what that type needs', async () => {
    const { user, onSend, onChange } = setup();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByText('up to 30 days')).toBeTruthy();
    expect(screen.getByText(/Approved by a security approver\./)).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: 'Fix pending' }));
    expect(screen.queryByLabelText('Impact')).toBeNull();
    await user.click(send());
    expect(document.activeElement).toBe(screen.getByLabelText('Reason'));
    expect(screen.getAllByText('This field is required.')).toHaveLength(4);
    expect(onSend).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Reason'), 'The new version needs a new runtime.');
    await user.type(screen.getByLabelText('Who is responsible'), 'Payments team');
    await user.type(screen.getByLabelText('Ticket'), 'https://example.com/7');
    const expires = screen.getByLabelText<HTMLInputElement>('Expires on');
    expect([expires.min, expires.max]).toEqual(['2026-12-26', '2027-01-24']);
    fireEvent.change(expires, { target: { value: dayFrom(now, 31) } });
    expect(screen.getByText('Choose a date from Dec 26, 2026 to Jan 24, 2027.')).toBeTruthy();
    fireEvent.change(expires, { target: { value: dayFrom(now, 30) } });
    await user.click(send());
    expect(onSend).toHaveBeenCalledExactlyOnceWith({
      type: 'remediation-pending',
      reason: 'The new version needs a new runtime.',
      owner: 'Payments team',
      ticket: 'https://example.com/7',
      expires: '2027-01-24',
    });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ expires: '2027-01-24' }));
  });

  it('warns when leaving a field with something wrong, not an empty one', async () => {
    const { user } = setup({ initial: { ...EMPTY_DRAFT, type: 'risk-acceptance' } });
    await user.click(screen.getByLabelText('Reason'));
    await user.tab();
    expect(screen.queryByText('This field is required.')).toBeNull();
    await user.type(screen.getByLabelText('Impact'), 'Little');
    expect(screen.queryByText(/Write at least/)).toBeNull();
    await user.tab();
    expect(screen.getByText('Write at least 20 characters.')).toBeTruthy();
  });

  it('keeps the text while it is sent and when it fails', async () => {
    const initial = {
      ...EMPTY_DRAFT,
      type: 'false-positive',
      reason: 'It is not used here.',
      evidence: 'Only the date parser is imported.',
      expires: '2027-01-20',
    } as const;
    const { user, show, onSend } = setup({ initial });
    show({ pending: true });
    await user.click(screen.getByRole('button', { name: 'Sending…' }));
    await user.click(screen.getByRole('radio', { name: 'Fix pending' }));
    expect(onSend).not.toHaveBeenCalled();
    show({ pending: false, error: 'The service did not answer.' });
    expect(screen.getByRole('alert').textContent).toContain('The service did not answer.');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Reason').value).toBe(initial.reason);
    await user.click(send());
    expect(onSend).toHaveBeenCalledOnce();
  });

  it('offers only a false positive for a secret, and nothing where it is not stored', () => {
    const { show } = setup({
      types: types.slice(0, 1),
      initial: { ...EMPTY_DRAFT, type: 'risk-acceptance' },
    });
    expect(screen.getByText(/A real secret cannot be accepted/)).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('radio').checked).toBe(true);
    expect(screen.getByLabelText('Evidence')).toBeTruthy();
    show({ blocked: 'Sample data' });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
    fireEvent.submit(document.querySelector('form') ?? document.body);
    expect(screen.queryByText('This field is required.')).toBeNull();
  });
});
