// Local harness: renders the tab (or the hub with ?view=hub) from a sample report, outside
// Azure DevOps (no SDK, no auth).
import 'azure-devops-ui/Core/override.css';
import '../build-tab/styles.css';
import '../hub/hub.css';
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { Surface, SurfaceBackground } from 'azure-devops-ui/Surface';
import { ShiftGuardView } from '../build-tab/ShiftGuardView.js';
import { HubView } from '../hub/HubView.js';
import { groupByPipeline, type PipelineRun } from '../shared/hub.js';
import { parseReport, type Report } from '../shared/report.js';

async function main(): Promise<void> {
  const response = await fetch('sample-report.json');
  const report: Report = parseReport(await response.text());
  const hub = new URLSearchParams(window.location.search).get('view') === 'hub';
  ReactDOM.render(
    <Surface background={SurfaceBackground.neutral}>
      {hub ? (
        <HubView
          pipelines={groupByPipeline(sampleRuns(report))}
          errors={[]}
          pinned={{ trivy: '0.77.0', checkov: '3.4.5', gitleaks: '8.30.1', opengrep: '2.2.0' }}
          onQueue={() =>
            new Promise((resolve) => {
              setTimeout(() => {
                resolve('https://dev.azure.com/example/_build/results?buildId=1');
              }, 600);
            })
          }
          onRefresh={() => undefined}
        />
      ) : (
        <ShiftGuardView report={report} />
      )}
    </Surface>,
    document.getElementById('root'),
  );
}

/** Three pipelines over five days, fixing findings over time; some code findings get CWEs. */
function sampleRuns(report: Report): PipelineRun[] {
  const cwes = [['CWE-89'], ['CWE-78'], ['CWE-798'], ['CWE-89'], ['CWE-1333']];
  const runs: PipelineRun[] = [];
  const names = ['payments-api', 'web-frontend', 'infra-terraform'];
  names.forEach((name, p) => {
    for (let day = 0; day < 5; day += 1) {
      const r = structuredClone(report);
      const keep = Math.max(0, r.findings.length - day * 12 - p * 30);
      r.findings = r.findings
        .slice(0, keep)
        .map((f, i) => ({ ...f, ...(i < 5 ? { cwe: cwes[i] ?? [] } : {}) }));
      for (const s of Object.keys(r.summary.bySeverity) as (keyof typeof r.summary.bySeverity)[]) {
        r.summary.bySeverity[s] = r.findings.filter(
          (f) => f.severity === s && f.suppression === undefined,
        ).length;
      }
      const blocking = r.findings.filter(
        (f) => f.suppression === undefined && (f.severity === 'critical' || f.severity === 'high'),
      ).length;
      r.gate = {
        ...r.gate,
        blocking,
        status: blocking > 0 ? 'failed' : r.findings.length > 0 ? 'passed-with-issues' : 'passed',
      };
      if (p === 2)
        r.tools = r.tools.map((t) => (t.name === 'trivy' ? { ...t, version: '0.70.0' } : t));
      runs.push({
        definitionId: p + 1,
        definitionName: name,
        buildId: 100 * (p + 1) + day,
        buildNumber: `20261217.${String(day + 1)}`,
        branch: 'main',
        finishTime: new Date(Date.UTC(2026, 11, 17 + day, 9 + p)).toISOString(),
        url: 'https://dev.azure.com/example/_build/results?buildId=1',
        report: r,
      });
    }
  });
  return runs;
}

void main();
