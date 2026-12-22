// Sample data: the findings of the real demo report, split into invented pipelines and dates.
// Administrators can look at it in the portal, and it is what local development shows.
import reportFile from '../../../ui/public/sample-report.json' with { type: 'json' };
import { countActive } from '@shiftguard/core/metrics';
import { parseReport, type Report, type ReportFinding } from '@shiftguard/core/report-schema';
import type { DataStore } from './reads.js';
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
