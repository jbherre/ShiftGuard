// Local harness: renders the tab (or the hub with ?view=hub) from a sample report, outside
// Azure DevOps (no SDK, no auth). ?lang=es and ?theme=dark choose how.
import '@shiftguard/design/fonts.css';
import '@shiftguard/design/styles.css';
import '../host.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { startI18n } from '@shiftguard/design';
import { BuildView } from '../build-tab/BuildView.js';
import { HubView } from '../hub/HubView.js';
import { FullScreen, sampleLayout } from '../shared/fullscreen.js';
import { groupByPipeline, type PipelineRun } from '../shared/hub.js';
import { parseReport, type Report } from '../shared/report.js';
import { SAMPLE_LINKS, SectionMenu } from '../shared/section.js';

const LINK = 'https://dev.azure.com/example/_build/results?buildId=1';

async function main(): Promise<void> {
  const query = new URLSearchParams(window.location.search);
  document.documentElement.dataset['theme'] = query.get('theme') === 'dark' ? 'dark' : 'light';
  await startI18n(query.get('lang') === 'es' ? 'es' : 'en');
  const response = await fetch('sample-report.json');
  const report: Report = parseReport(await response.text());
  const root = document.getElementById('root');
  if (root === null) return;
  createRoot(root).render(
    <StrictMode>
      {query.get('view') === 'hub' ? (
        <FullScreen layout={sampleLayout()}>
          <HubView
            pipelines={groupByPipeline(sampleRuns(report))}
            errors={[]}
            pinned={{ trivy: '0.77.0', checkov: '3.4.5', gitleaks: '8.30.1', opengrep: '2.2.0' }}
            onQueue={() =>
              new Promise((resolve) => {
                setTimeout(resolve, 600, LINK);
              })
            }
            onRefresh={() => undefined}
            menu={<SectionMenu links={SAMPLE_LINKS} current="overview" />}
          />
        </FullScreen>
      ) : (
        <BuildView report={report} links={SAMPLE_LINKS} governance />
      )}
    </StrictMode>,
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
        url: LINK,
        report: r,
      });
    }
  });
  return runs;
}

void main();
