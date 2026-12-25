// Sample data: the findings of the real demo report, split into invented pipelines and dates.
// Administrators can look at it in the portal, and it is what local development shows.
import reportFile from '../../../ui/public/sample-report.json' with { type: 'json' };
import { countActive } from '@shiftguard/core/metrics';
import { parseReport, type Report, type ReportFinding } from '@shiftguard/core/report-schema';
import {
  decide,
  submit,
  type Actor,
  type Change,
  type Decision,
  type RequestDraft,
} from '@shiftguard/core/requests';
import type { Role } from '@shiftguard/core/roles';
import type { DataStore } from './reads.js';
import { repositoryOf } from './repositories.js';
import { memoryRequests, type RequestStore } from './requests.js';
import type { FindingRow, PipelineRow, ScanRow } from './queries.js';

const DAY = 86_400_000;
const PROJECT = 'contoso/Store';
/** The invented repositories do not exist: links go to the demo, which has this same code. */
const DEMO = 'https://github.com/jbherre/ShiftGuard/blob/main/demo';

const PIPELINES = [
  {
    id: 1,
    name: 'payments-api',
    branch: 'main',
    hours: 1,
    tools: ['trivy', 'opengrep', 'gitleaks'],
  },
  {
    id: 2,
    name: 'web-frontend',
    branch: 'main',
    hours: 2,
    tools: ['trivy', 'opengrep', 'gitleaks'],
  },
  {
    id: 3,
    name: 'infra-terraform',
    repository: 'platform-infra',
    branch: 'main',
    hours: 6,
    tools: ['checkov', 'gitleaks'],
  },
  { id: 4, name: 'base-image', branch: 'release/4', hours: 22, tools: ['trivy', 'checkov'] },
  {
    id: 5,
    name: 'network-module',
    repository: 'platform-infra',
    branch: 'main',
    hours: 55,
    tools: ['checkov'],
  },
  { id: 6, name: 'docs-site', branch: 'main', hours: 74, tools: ['trivy', 'gitleaks'] },
];

const owner = (f: ReportFinding, index: number): number => {
  if (f.file === 'app/requirements.txt') return 1;
  if (f.file === 'app/package-lock.json') return 2;
  if (f.file === 'Dockerfile') return 4;
  // Only the ones that pass go to network-module, to have a lane with warnings alone.
  return f.severity === 'high' || f.severity === 'critical' || index % 3 === 0 ? 3 : 5;
};

/** The listed fields that have a value: a stored row never has an undefined one. */
function only<T extends object, K extends keyof T>(from: T, keys: readonly K[]) {
  const entries = keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]);
  return Object.fromEntries(entries) as { [P in K]?: Exclude<T[P], undefined> };
}

/** Same numbers on every start: tests can rely on them. */
const spread = (text: string, range: number) => Number.parseInt(text.slice(0, 6), 16) % range;

let report: Report | undefined;

export function sampleData(now: Date): {
  pipelines: PipelineRow[];
  scans: ScanRow[];
  findings: FindingRow[];
} {
  report ??= parseReport(JSON.stringify(reportFile));
  const at = (days: number) => new Date(now.getTime() - days * DAY).toISOString();
  const findings = report.findings.map((f, i): FindingRow => {
    const { suppression, package: pkg } = f;
    const age = 1 + spread(f.fingerprint, f.severity === 'critical' ? 9 : 75);
    return {
      fingerprint: f.fingerprint,
      severity: f.severity,
      tool: f.tool,
      ruleId: f.ruleId,
      title: f.title,
      ...only(f, ['file', 'startLine', 'cve', 'description', 'helpUri', 'cwe', 'score']),
      ...(f.file === undefined
        ? {}
        : {
            codeUrl: `${DEMO}/${f.file}${f.startLine === undefined ? '' : `#L${String(f.startLine)}`}`,
          }),
      pipeline: `${PROJECT}/${String(owner(f, i))}`,
      status: suppression === undefined ? 'active' : 'suppressed',
      ...(pkg === undefined ? {} : { packageName: pkg.name }),
      ...(pkg === undefined ? {} : only(pkg, ['installedVersion', 'fixedVersion'])),
      ...(suppression === undefined
        ? {}
        : { suppressionNote: `ShiftGuard ${suppression.type}: ${suppression.reason}` }),
      firstSeen: at(age),
      lastSeen: at(0),
    };
  });
  // Fixed ones, so there is a time to fix to show.
  const times = { critical: 5, high: 22, medium: 104, low: 71 } as const;
  for (const [severity, days] of Object.entries(times)) {
    for (let i = 0; i < 6; i += 1) {
      const fixedDaysAgo = 2 + i * 4;
      findings.push({
        pipeline: `${PROJECT}/${String((i % 3) + 1)}`,
        fingerprint: `${severity.length.toString(16)}${String(i)}`.padStart(32, 'f'),
        status: 'fixed',
        severity: severity as keyof typeof times,
        tool: 'trivy',
        ruleId: `CVE-2025-1${String(i)}0${String(days)}`,
        title: `Fixed example ${String(i + 1)} (${severity})`,
        file: 'app/requirements.txt',
        firstSeen: at(fixedDaysAgo + days + (i - 2.5)),
        lastSeen: at(fixedDaysAgo + 1),
        fixedAt: at(fixedDaysAgo),
      });
    }
  }

  const scans: ScanRow[] = [];
  const pipelines = PIPELINES.map((p): PipelineRow => {
    const pipeline = `${PROJECT}/${String(p.id)}`;
    const own = findings.filter((f) => f.pipeline === pipeline);
    const counts = countActive(own);
    const blocking = counts.critical + counts.high;
    const active = own.filter((f) => f.status === 'active').length;
    const scan = (back: number): ScanRow => {
      // Older scans had a little more of everything; the last one is exact.
      const more = (n: number) => (back === 0 ? n : Math.round(n * (1 + back * 0.018)));
      const bySeverity = {
        critical: more(counts.critical),
        high: more(counts.high) + (back % 4 === 1 && counts.high > 0 ? 1 : 0),
        medium: more(counts.medium),
        low: Math.max(0, counts.low - Math.round(back * 0.1)),
        info: counts.info,
      };
      const stops = bySeverity.critical + bySeverity.high;
      return {
        pipeline,
        buildId: p.id * 1000 + 40 - back,
        generatedAt: at(back + p.hours / 24),
        gate: stops > 0 ? 'failed' : active > 0 ? 'passed-with-issues' : 'passed',
        threshold: 'high',
        blocking: stops,
        bySeverity,
        tools: p.tools,
        source: { repository: p.repository ?? p.name, branch: p.branch, pipeline: p.name },
      };
    };
    const history = Array.from({ length: 30 }, (_, back) => scan(back));
    scans.push(...history);
    return {
      ...scan(0),
      blocking,
      active,
      suppressed: own.filter((f) => f.status === 'suppressed').length,
      updatedAt: at(p.hours / 24),
    };
  });
  return { pipelines, scans, findings };
}

export function sampleStore(now: Date): DataStore {
  const { pipelines, scans, findings } = sampleData(now);
  return {
    listPipelines: () => Promise.resolve(pipelines),
    listScans: (p, limit) => Promise.resolve(scans.filter((s) => s.pipeline === p).slice(0, limit)),
    listFindings: (p) => Promise.resolve(findings.filter((f) => f.pipeline === p)),
    getFinding: (p, id) =>
      Promise.resolve(findings.find((f) => f.pipeline === p && f.fingerprint === id)),
  };
}

const someone = (name: string, role: Role): Actor => ({
  subject: `sample-${name}`,
  email: `${name}@example.com`,
  roles: [role],
});
/** The invented people; the public demo lets its visitor be any of them. */
export const SAMPLE_PEOPLE = {
  developer: someone('laura', 'Developer'),
  security: someone('marco', 'SecurityApprover'),
  risk: someone('ines', 'RiskOwner'),
} as const;

type Step = [days: number, action: Decision, who: keyof typeof SAMPLE_PEOPLE, comment?: string];

/** Requests in the states a team sees most, made with the same rules as the real ones. */
export function sampleRequests(now: Date): RequestStore {
  const { pipelines, findings } = sampleData(now);
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const until = (days: number) => ago(-days).toISOString().slice(0, 10);
  const changes: Change[] = [];

  const add = (rule: string, sent: number, draft: RequestDraft, steps: Step[]) => {
    const f = findings.find((x) => x.ruleId === rule && x.status === 'active');
    const from = pipelines.find((p) => p.pipeline === f?.pipeline);
    if (f === undefined || from === undefined) throw new Error(`The sample has no ${rule}`);
    const { pipeline, fingerprint, tool, ruleId, title, severity, file } = f;
    const at = ago(sent);
    const number = String(changes.filter((c) => c.request.version === 1).length + 1);
    let change = submit(
      {
        id: `EXC-${String(at.getUTCFullYear())}-${number.padStart(4, '0')}`,
        draft,
        target: {
          ...{ repository: repositoryOf(from).id, pipeline, fingerprint, tool, ruleId, title },
          severity,
          ...(file === undefined ? {} : { file }),
        },
      },
      SAMPLE_PEOPLE.developer,
      at,
    );
    changes.push(change);
    for (const [days, action, who, comment] of steps) {
      change = decide(change.request, action, SAMPLE_PEOPLE[who], {
        comment,
        current: { severity },
        now: ago(days),
      });
      changes.push(change);
    }
  };

  const plan = { owner: 'Web team', ticket: 'https://dev.azure.com/contoso/Store/_workitems' };
  // lodash, medium
  add(
    'CVE-2020-28500',
    80,
    {
      type: 'remediation-pending',
      reason: 'The new version goes out with the next release, after testing the price formats.',
      expires: until(9),
      ...plan,
    },
    [[79, 'approve', 'security', 'Checked with the team: the plan and its date are realistic.']],
  );
  // A base image without a fixed version, high
  add(
    'CKV_DOCKER_7',
    20,
    {
      type: 'risk-acceptance',
      reason: 'The base image is rebuilt every night, so it always has the latest fixes.',
      expires: until(60),
      ...plan,
      owner: 'Platform team',
      impact: 'The image could change from one day to the next without anyone noticing.',
      controls: 'Every build scans the image, and only an approved digest is deployed.',
    },
    [
      [19, 'approve', 'security', 'Checked that only approved digests reach production.'],
      [17, 'approve', 'risk', 'Accepted for this quarter, until the new base image is ready.'],
    ],
  );
  // body-parser, low
  add(
    'CVE-2026-12590',
    12,
    {
      type: 'false-positive',
      reason: 'The size limit is a constant in our code, so nobody can send a wrong one.',
      expires: until(200),
      evidence: 'The limit is set once when the server starts, and no request can change it.',
    },
    [[11, 'reject', 'security', 'True today, but there is a fixed version and it is one line.']],
  );
  // minimist, critical
  add(
    'CVE-2021-44906',
    2,
    {
      type: 'remediation-pending',
      reason: 'The fixed version breaks the build scripts; the team is adapting them this week.',
      expires: until(9),
      ...plan,
    },
    [[1, 'approve', 'security', 'It is only used while building, never with data from outside.']],
  );
  // lodash templates, high
  add(
    'CVE-2021-23337',
    1,
    {
      type: 'remediation-pending',
      reason: 'The update needs new tests for the email templates, planned for the next sprint.',
      expires: until(25),
      ...plan,
    },
    [],
  );
  // Port 22 open in the image, medium
  add(
    'CKV_DOCKER_1',
    4,
    {
      type: 'risk-acceptance',
      reason: 'Support connects over SSH until the new remote console is ready.',
      expires: until(90),
      ...plan,
      owner: 'Platform team',
      impact: 'Someone inside the network could try to sign in to the container.',
      controls: 'The port is only open to the support network, with a key for each person.',
    },
    [[3, 'request-changes', 'security', 'Say who reviews those keys, and when it will be closed.']],
  );
  return memoryRequests(changes);
}
