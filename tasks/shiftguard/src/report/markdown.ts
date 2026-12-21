import {
  SEVERITIES,
  compareSeverity,
  meetsThreshold,
  type Finding,
  type PackageInfo,
  type ScanReport,
} from '@shiftguard/core';
import { upgradesFrom } from '@shiftguard/core/fixes';

const ICON: Record<string, string> = {
  critical: '🟥',
  high: '🟧',
  medium: '🟨',
  low: '🟦',
  info: '⬜',
};

const STATUS: Record<ScanReport['gate']['status'], string> = {
  passed: '✅ **Passed**',
  'passed-with-issues': '⚠️ **Passed with issues**',
  failed: '❌ **Failed**',
};

/** Escapes untrusted scanner text before it goes into the run summary. */
export function escapeMarkdown(text: string, max = 120): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  const cut = oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
  return cut.replace(/[\\`*_{}[\]()#+!|<>~]/g, (c) => `\\${c}`);
}

/** Markdown shown in the "ShiftGuard" section of the pipeline run summary. */
export function renderSummary(report: ScanReport, topN = 10): string {
  const { gate, summary, policy } = report;
  const lines: string[] = [];

  lines.push(
    `${STATUS[gate.status]} · policy \`${gate.threshold}\` · ${String(gate.blocking)} blocking · ${String(summary.active)} active · ${String(summary.suppressed)} suppressed`,
    '',
    `| ${SEVERITIES.map((s) => `${ICON[s] ?? ''} ${s}`).join(' | ')} |`,
    `|${SEVERITIES.map(() => ':-:').join('|')}|`,
    `| ${SEVERITIES.map((s) => String(summary.bySeverity[s])).join(' | ')} |`,
    '',
  );

  // What blocks comes first (with gateOn: new, the findings this pull request introduced).
  const blocks = (f: Finding): number =>
    meetsThreshold(f.severity, gate.threshold) && (gate.scope !== 'new' || f.introduced !== false)
      ? 0
      : 1;
  const blocking = report.findings
    .filter((f) => f.suppression === undefined)
    .sort((a, b) => blocks(a) - blocks(b) || compareSeverity(a.severity, b.severity))
    .slice(0, topN);
  if (blocking.length > 0) {
    lines.push(
      `**Top findings**`,
      '',
      '| Severity | Rule | Location | Tool |',
      '|---|---|---|---|',
    );
    for (const f of blocking) {
      lines.push(
        `| ${ICON[f.severity] ?? ''} ${f.severity}${f.introduced === true ? ' 🆕' : ''} | ${ruleCell(f)} | ${locationCell(f)} | ${f.tool} |`,
      );
    }
    lines.push('');
  }

  const active = report.exceptions.filter(
    (e) => e.status === 'active' || e.status === 'expiring-soon',
  ).length;
  const problems = report.exceptions.filter(
    (e) => e.status === 'expired' || e.status === 'rejected',
  ).length;
  lines.push(
    `Exceptions: ${String(active)} active, ${String(problems)} expired or rejected · Excluded by policy: ${String(summary.excluded)}`,
    '',
    `Tools: ${report.tools.map((t) => (t.status === 'skipped' ? `${t.name} (skipped)` : `${t.name} ${t.version ?? ''} (${t.status})`)).join(' · ')} · Policy source: ${policy.configFile ?? 'task inputs / defaults'}`,
    '',
    'Open the **ShiftGuard** tab of this run for the full, filterable list.',
  );
  return lines.join('\n');
}

/** The first upgrade that fixes it: scanners list one per maintained branch ("2.2.4, 3.0.1"). */
function nextVersion(pkg: PackageInfo): string {
  return upgradesFrom(pkg.installedVersion, pkg.fixedVersion)[0] ?? pkg.fixedVersion ?? '';
}

function ruleCell(f: Finding): string {
  const title = escapeMarkdown(f.title, 80);
  const pkg =
    f.package === undefined
      ? ''
      : ` — ${escapeMarkdown(f.package.name, 60)} ${escapeMarkdown(f.package.installedVersion ?? '', 30)}${f.package.fixedVersion === undefined ? '' : ` → ${escapeMarkdown(nextVersion(f.package), 40)}`}`;
  return `\`${escapeMarkdown(f.ruleId, 60).replace(/`/g, '')}\` ${title}${pkg}`;
}

function locationCell(f: Finding): string {
  if (f.file === undefined) return '—';
  return `${escapeMarkdown(f.file, 80)}${f.startLine === undefined ? '' : `:${String(f.startLine)}`}`;
}
