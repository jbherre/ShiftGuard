import { describe, expect, it } from 'vitest';
import {
  approversOf,
  assign,
  exportSchema,
  fileTarget,
  folderFor,
  governanceConfigSchema,
  parseRequestPath,
  parseRevocationPath,
  publishedSchema,
  isNamedAs,
  repositoryHash,
  repositoryKey,
  requestFileSchema,
  requestPath,
  revocationPath,
  stateOf,
  toPublished,
  toRequestFile,
  verifyRegistered,
  type Approver,
  type GovernanceConfig,
  type PullFacts,
  type PullVote,
  type RegisteredException,
} from '../src/governance/registry.js';
import type { Finding } from '../src/model/finding.js';
import type { ExceptionRequest, RequestTarget } from '../src/requests/exception-request.js';

const NOW = new Date('2026-12-25T12:00:00Z');
const SECURITY = '11111111-1111-4111-8111-aaaaaaaaaaaa';
const RISK = '22222222-2222-4222-8222-bbbbbbbbbbbb';
const config: GovernanceConfig = {
  schemaVersion: 1,
  governance: 'azure-devops',
  approvers: { security: { id: SECURITY, name: 'Security' }, risk: { id: RISK, name: 'Risk' } },
};
const print = 'a'.repeat(32);
const target: RequestTarget = {
  ...{ repository: 'contoso/Store/web', pipeline: 'contoso/Store/1', fingerprint: print },
  ...{ tool: 'trivy', ruleId: 'CVE-1', title: 'A problem', severity: 'low' },
};
const draft = {
  type: 'false-positive',
  reason: 'The function is never called.',
  evidence: 'Checked by hand in every call of the module.',
  expires: '2027-01-10',
} as const;
const vote = (id: string, value: number, ...votedFor: string[]): PullVote => ({
  ...{ id, name: id, vote: value, votedFor },
});
const pull = (patch: Partial<PullFacts> = {}): PullFacts => ({
  ...{ status: 'active', createdBy: 'dev', votes: [], bypassed: false },
  ...patch,
});
const finding = (patch: Partial<Finding> = {}): Finding => ({
  ...{ fingerprint: print, tool: 'trivy', ruleId: 'CVE-1', title: 'A problem', message: 'm' },
  ...{ severity: 'low', severitySource: 'score' },
  ...patch,
});

describe('configuration', () => {
  it('needs two different teams', () => {
    expect(governanceConfigSchema.safeParse(config).success).toBe(true);
    const one = { ...config, approvers: { ...config.approvers, risk: config.approvers.security } };
    expect(governanceConfigSchema.safeParse(one).error?.issues[0]?.message).toMatch(/another team/);
  });
});

describe('files', () => {
  it('names each file by its folder, id and fingerprint, and reads only that', () => {
    const path = {
      folder: folderFor(['security', 'risk']),
      id: 'EXC-2026-0042',
      ...{ repository: repositoryHash(target.repository), fingerprint: print },
    };
    expect(parseRequestPath(requestPath(path))).toEqual(path);
    expect(folderFor(['security'])).toBe('one-approval');
    expect(
      parseRequestPath(`/requests/one-approval/EXC-2026-0042.${'0'.repeat(8)}.${print}.json`)
        ?.folder,
    ).toBe('one-approval');
    for (const bad of ['/requests/other/EXC-2026-0042.json', `/x${requestPath(path)}`]) {
      expect(parseRequestPath(bad)).toBeUndefined();
    }
    // The published value for "foobar": the names must not change between versions.
    expect(repositoryHash('FooBar')).toBe('bf9cf968');
    const file = toRequestFile(path.id, target, draft, NOW);
    expect(isNamedAs(file, path)).toBe(true);
    expect(isNamedAs(file, { ...path, repository: '00000000' })).toBe(false);
    expect(parseRevocationPath(revocationPath('EXC-2026-0042'))).toBe('EXC-2026-0042');
    expect(parseRevocationPath('/revocations/x.json')).toBeUndefined();
  });

  it('keeps the request without saying who approves it', () => {
    const file = toRequestFile('EXC-2026-0042', { ...target, file: 'a.ts' }, draft, NOW);
    const read = requestFileSchema.parse(JSON.parse(JSON.stringify(file)));
    expect(read).toEqual(file);
    expect(fileTarget(read)).toEqual({ ...target, file: 'a.ts' });
    expect(requestFileSchema.safeParse({ ...file, approvedBy: ['me'] }).success).toBe(false);
  });

  it('publishes who approved without their email', () => {
    const request: ExceptionRequest = {
      ...{ id: 'EXC-2026-0042', kind: 'exception', version: 2, state: 'approved' },
      requester: { subject: 's1', email: 'dev@example.test' },
      ...{ target, draft, renewals: 0, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() },
      approvals: [
        { stage: 'security', subject: 's2', email: 'sec@example.test', at: NOW.toISOString() },
      ],
    };
    const out = publishedSchema.parse(toPublished(request, (s) => `#${s}`));
    expect(JSON.stringify(out)).not.toContain('@');
    expect(out).toMatchObject({ requester: '#s1', approvals: [{ stage: 'security', by: '#s2' }] });
  });

  it('identifies a repository by its organization and project, except in GitHub', () => {
    const from = { organization: 'contoso', project: 'Store', repository: 'web' };
    expect(repositoryKey(from)).toBe('contoso/Store/web');
    expect(repositoryKey({ ...from, repository: 'o/r', provider: 'github' })).toBe(
      'github.com/o/r',
    );
  });

  it('exports with a known format', () => {
    const file = toRequestFile('EXC-2026-0042', target, draft, NOW);
    const out = {
      ...{ schemaVersion: 1, exportedAt: NOW.toISOString(), from: 'aws' },
      exceptions: [{ ...file, requester: 'dev@example.test', approvals: [] }],
    };
    expect(exportSchema.safeParse(out).success).toBe(true);
  });
});

describe('votes', () => {
  it('counts who voted for a team, never the requester nor who has no authority', () => {
    const votes = [
      vote('DEV', 10, SECURITY),
      vote('sec', 10, SECURITY.toUpperCase()),
      vote('risk', 5, RISK),
      vote('other', 10),
      vote('waits', -5, SECURITY),
    ];
    expect(approversOf(pull({ votes }), config)).toEqual([
      { by: 'sec', name: 'sec', stages: ['security'] },
      { by: 'risk', name: 'risk', stages: ['risk'] },
    ]);
  });

  it('needs a different person for each stage', () => {
    const both: Approver = { by: 'x', name: 'x', stages: ['security', 'risk'] };
    const sec: Approver = { by: 'y', name: 'y', stages: ['security'] };
    expect(assign([both], ['security', 'risk'])).toBeUndefined();
    expect(assign([both], ['security'])?.get('security')?.by).toBe('x');
    // The first choice does not work: it looks for another one.
    const found = assign([both, sec], ['security', 'risk']);
    expect([found?.get('security')?.by, found?.get('risk')?.by]).toEqual(['y', 'x']);
  });

  it('reads the state of a request from its pull request', () => {
    const two = ['security', 'risk'] as const;
    const state = (patch: Partial<PullFacts>, revoked = false) =>
      stateOf(pull(patch), config, two, revoked);
    expect(state({})).toBe('pending-security');
    expect(state({ votes: [vote('s', 10, SECURITY)] })).toBe('pending-risk');
    expect(state({ votes: [vote('s', -5, SECURITY)] })).toBe('changes-requested');
    expect(state({ votes: [vote('x', -5)] })).toBe('pending-security');
    expect(state({ status: 'completed' })).toBe('approved');
    expect(state({ status: 'completed' }, true)).toBe('revoked');
    expect(state({ status: 'abandoned' })).toBe('withdrawn');
    expect(state({ status: 'abandoned', votes: [vote('r', -10, RISK)] })).toBe('rejected');
  });
});

describe('what a scan accepts', () => {
  const sec: Approver = { by: 'sec', name: '', stages: ['security'] };
  const risk: Approver = { by: 'risk', name: '', stages: ['risk'] };
  const registered = (patch: Partial<RegisteredException> = {}): RegisteredException => ({
    file: toRequestFile('EXC-2026-0042', target, draft, NOW),
    ...{ requester: 'dev', approvers: [sec], renewals: 0, approvedAt: NOW.toISOString() },
    ...patch,
  });
  const verify = (r: RegisteredException, f = finding(), repository = 'Contoso/store/web') =>
    verifyRegistered([r], [f], repository, NOW);

  it('gives the gate an entry that names roles', () => {
    expect(verify(registered())).toEqual({
      problems: [],
      entries: [
        {
          ...{ id: 'EXC-2026-0042', type: 'false-positive', scope: { fingerprint: print } },
          ...{ reason: draft.reason, approvedBy: ['SecurityApprover'], expires: draft.expires },
        },
      ],
    });
  });

  it('ignores what is about another repository or is no longer found', () => {
    expect(verify(registered(), finding(), 'contoso/Store/api').entries).toEqual([]);
    expect(verify(registered(), finding({ fingerprint: 'b'.repeat(32) }))).toEqual({
      ...{ entries: [], problems: [] },
    });
  });

  it('does not apply one that says it is about something else', () => {
    for (const other of [{ ruleId: 'CVE-2' }, { tool: 'checkov' }, { file: 'src/pay.ts' }]) {
      const { entries, problems } = verify(registered(), finding(other));
      expect(entries).toEqual([]);
      expect(problems[0]).toMatch(/describes another finding/);
    }
    expect(verify(registered(), finding({ title: 'Reworded' })).entries).toHaveLength(1);
  });

  it('asks for what the severity of the scan needs, not the one of the file', () => {
    const { entries, problems } = verify(registered(), finding({ severity: 'high' }));
    expect(entries).toEqual([]);
    expect(problems[0]).toMatch(/a high finding needs .*SecurityApprover and RiskOwner, two/);
    const two = registered({ approvers: [sec, risk] });
    expect(verify(two, finding({ severity: 'high' })).entries).toHaveLength(1);
  });

  it('asks the risk owner when the severity was overridden or it is renewed too often', () => {
    expect(verify(registered(), finding({ severitySource: 'override' })).entries).toEqual([]);
    expect(verify(registered({ renewals: 3 })).problems[0]).toMatch(/renewal 3/);
  });

  it('asks for both when the earlier ones cannot be counted', () => {
    const { entries, problems } = verify(registered({ renewals: undefined }));
    expect(entries).toEqual([]);
    expect(problems[0]).toMatch(/earlier requests that cannot be read needs .* and RiskOwner/);
  });

  it('measures how long it lasts from the approval, so it does not start to apply later', () => {
    const long = { ...draft, expires: '2028-01-15' };
    const file = toRequestFile('EXC-2026-0042', target, long, NOW);
    const late = new Date('2027-11-25T12:00:00Z');
    const check = (approvedAt: string) =>
      verifyRegistered(
        [registered({ file, approvedAt, approvers: [sec, risk] })],
        [finding({ severity: 'critical' })],
        target.repository,
        late,
      );
    expect(check(NOW.toISOString()).problems[0]).toMatch(/at most \d+ days from its approval/);
    expect(check('').entries).toEqual([]);
    expect(check('2027-11-20T12:00:00Z').entries).toHaveLength(1);
  });

  it('says nothing of an expired one that was renewed', () => {
    const ids = (...list: [string, string][]) =>
      verifyRegistered(
        list.map(([id, expires]) =>
          registered({ file: toRequestFile(id, target, { ...draft, expires }, NOW) }),
        ),
        [finding()],
        target.repository,
        new Date('2027-01-05T12:00:00Z'),
      ).entries.map((e) => e.id);
    const old: [string, string] = ['EXC-2026-0001', '2026-12-30'];
    expect(ids(old, ['EXC-2026-0002', '2027-01-10'])).toEqual(['EXC-2026-0002']);
    expect(ids(old)).toEqual(['EXC-2026-0001']);
  });

  it('does not count the requester', () => {
    const own = registered({ approvers: [{ ...sec, by: 'DEV' }] });
    expect(verify(own).problems[0]).toMatch(/SecurityApprover, someone other than the requester/);
  });

  it('carries the ticket of a plan', () => {
    const plan = {
      type: 'remediation-pending',
      ...{ reason: draft.reason, expires: draft.expires },
      ...{ owner: 'Web team', ticket: 'https://example.test/1' },
    } as const;
    const file = toRequestFile('EXC-2026-0042', target, plan, NOW);
    expect(verify(registered({ file })).entries[0]?.ticket).toBe('https://example.test/1');
  });
});
