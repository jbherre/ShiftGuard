// The local page: a project with requests in every state. Nobody in it exists.
import { bySeverity } from '@shiftguard/core/metrics';
import type { GovernanceConfig, GovernanceMode } from '@shiftguard/core/governance';
import type { Report } from '@shiftguard/core/report-schema';
import type { RequestDraft } from '@shiftguard/core/requests';
import type { PipelineRun } from '../../ui/src/shared/hub.js';
import { createRequest, decideRequest, revokeRequest } from './actions.js';
import { memoryBackend, type Memory } from './memory.js';
import type { Person } from './ports.js';
import { load, type RequestRecord } from './registry.js';
import { initialize } from './setup.js';

const guid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const PEOPLE = {
  laura: { id: guid(1), name: 'Laura Gómez' },
  marco: { id: guid(2), name: 'Marco Ruiz' },
  ines: { id: guid(3), name: 'Inés Vidal' },
} as const satisfies Record<string, Person>;
export const TEAMS = [
  { id: guid(11), name: 'Security', members: [PEOPLE.marco] },
  { id: guid(12), name: 'Risk owners', members: [PEOPLE.ines] },
  { id: guid(13), name: 'Store Team', members: [PEOPLE.laura, PEOPLE.marco] },
];
export const CONFIG: GovernanceConfig = {
  schemaVersion: 1,
  governance: 'azure-devops',
  approvers: {
    security: { id: guid(11), name: 'Security' },
    risk: { id: guid(12), name: 'Risk owners' },
  },
};

export function sampleRun(
  report: Report,
  id: number,
  name: string,
  { repository = name, mode }: { repository?: string | undefined; mode?: GovernanceMode } = {},
): PipelineRun {
  const policy = mode === undefined ? report.policy : { ...report.policy, governance: mode };
  return {
    ...{
      definitionId: id,
      definitionName: name,
      buildId: id * 100,
      buildNumber: `20261224.${String(id)}`,
    },
    ...{ branch: 'main', finishTime: '2026-12-24T10:00:00Z' },
    url: 'https://dev.azure.com/contoso/Store/_build/results?buildId=1',
    report: {
      ...report,
      policy,
      source: { repository, provider: 'azure-repos' },
    },
  };
}

const day = (now: Date, days: number) =>
  new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

export async function sampleBackend(report: Report, today: Date): Promise<Memory> {
  // Without the suppression of the sample: here the exceptions are the ones of the repository.
  const open: Report = {
    ...report,
    findings: report.findings
      .map((f) => {
        const { suppression, ...rest } = f;
        return suppression === undefined ? f : rest;
      })
      .sort((a, b) => bySeverity(a.severity, b.severity)),
  };
  const old = sampleRun(open, 2, 'legacy-reports');
  // As reports were before 1.6: they do not say the repository.
  delete old.report.source;
  let clock = today.getTime() - 5 * 86_400_000;
  const backend = memoryBackend({
    me: PEOPLE.laura,
    teams: TEAMS,
    now: () => new Date((clock += 60_000)),
    runs: {
      runs: [sampleRun(open, 1, 'store-api', { mode: 'azure-devops' }), old],
      errors: [],
    },
  });
  await initialize(backend, CONFIG);

  const pending = (reason: string): RequestDraft => ({
    ...{ type: 'remediation-pending', reason, owner: 'Store Team', expires: day(today, 8) },
    ticket: 'https://dev.azure.com/contoso/Store/_workitems/edit/7',
  });
  const as = async (person: Person) => {
    backend.become(person);
    return load(backend, new Map(), new Date(clock));
  };
  const ask = async (tool: string, nth: number, draft: RequestDraft): Promise<string> => {
    const snapshot = await as(PEOPLE.laura);
    const finding = snapshot.findings.filter((f) => f.target.tool === tool)[nth];
    if (finding === undefined) throw new Error('The sample has no such finding');
    return createRequest(backend, snapshot, finding, draft, new Date(clock));
  };
  const act = async (
    person: Person,
    id: string,
    what: 'approve' | 'request-changes' | 'reject',
    comment: string,
  ) => {
    const snapshot = await as(person);
    const record = snapshot.records.find((r: RequestRecord) => r.file.id === id);
    if (record === undefined) throw new Error(`No ${id}`);
    await decideRequest(backend, snapshot, record, what, comment, new Date(clock));
  };

  const plan = await ask(
    'trivy',
    0,
    pending('The update breaks the reports module; the fix is planned for this sprint.'),
  );
  await act(PEOPLE.marco, plan, 'approve', 'The plan and the date are realistic.');
  await act(PEOPLE.ines, plan, 'approve', 'Accepted until the end of the sprint.');
  const other = await ask(
    'trivy',
    1,
    pending('It needs a newer runtime, which arrives with the next release.'),
  );
  await act(PEOPLE.marco, other, 'approve', 'The service has no public access meanwhile.');
  await ask('trivy', 2, pending('The new version changes the API that two services use.'));
  const asked = await ask('checkov', 0, pending('The network changes with the new environment.'));
  await act(
    PEOPLE.marco,
    asked,
    'request-changes',
    'Say what protects it until the network changes.',
  );
  const no = await ask('trivy', 3, pending('There is no time for it in this release.'));
  await act(PEOPLE.marco, no, 'reject', 'The fix is a patch version without changes: apply it.');
  const seen = await ask('trivy', 4, pending('The maintainer publishes the fix next week.'));
  await act(PEOPLE.marco, seen, 'approve', 'Confirmed with the project page.');
  await act(PEOPLE.ines, seen, 'approve', 'Accepted for these days.');
  const snapshot = await as(PEOPLE.laura);
  const last = snapshot.records.find((r) => r.file.id === seen);
  if (last !== undefined) {
    await revokeRequest(
      backend,
      snapshot,
      last,
      'The fix is already published and installed.',
      new Date(clock),
    );
  }
  return backend;
}
