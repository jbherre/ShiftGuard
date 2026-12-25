// The findings of the project, from the latest report of each pipeline: what can be excepted.
import { bySeverity } from '@shiftguard/core/metrics';
import { fileTarget, repositoryKey, type RequestFile } from '@shiftguard/core/governance';
import type { ReportFinding } from '@shiftguard/core/report-schema';
import type { RequestTarget } from '@shiftguard/core/requests';
import { groupByPipeline, type PipelineRun } from '../../ui/src/shared/hub.js';

export interface FoundFinding {
  target: RequestTarget;
  repositoryName: string;
  /** Still counts in some pipeline. */
  active: boolean;
  /** The exception that every pipeline with it applies. */
  exceptionId?: string;
}

export interface PipelineMode {
  id: number;
  name: string;
  url?: string;
  /** Without the repository in its report nothing can be requested: a task older than 1.6. */
  repository?: string;
  /** What the report says that governs its exceptions; older tasks say nothing: the file. */
  governed: boolean;
}

export const findingKey = ({
  repository,
  fingerprint,
}: Pick<RequestTarget, 'repository' | 'fingerprint'>): string =>
  `${repository.toLowerCase()}\n${fingerprint}`;

const targetOf = (repository: string, pipeline: string, f: ReportFinding): RequestTarget => ({
  ...{ repository, pipeline, fingerprint: f.fingerprint },
  ...{ tool: f.tool, ruleId: f.ruleId, title: f.title, severity: f.severity },
  ...(f.severitySource === 'override' ? { severityOverridden: true } : {}),
  ...(f.file === undefined ? {} : { file: f.file }),
});

export function readRuns(
  runs: readonly PipelineRun[],
  { organization, project }: { organization: string; project: string },
): { pipelines: PipelineMode[]; findings: FoundFinding[] } {
  const pipelines: PipelineMode[] = [];
  const found = new Map<string, FoundFinding[]>();
  for (const { latest } of groupByPipeline(runs)) {
    const { source, findings } = latest.report;
    const name = source?.repository;
    const repository =
      name === undefined
        ? undefined
        : repositoryKey({ organization, project, repository: name, provider: source?.provider });
    pipelines.push({
      id: latest.definitionId,
      name: latest.definitionName,
      governed: latest.report.policy.governance === 'azure-devops',
      ...(latest.url === undefined ? {} : { url: latest.url }),
      ...(repository === undefined ? {} : { repository }),
    });
    if (repository === undefined || name === undefined) continue;
    const pipeline = `${organization}/${project}/${String(latest.definitionId)}`;
    const seen = new Set<string>();
    for (const f of findings) {
      const target = targetOf(repository, pipeline, f);
      const key = findingKey(target);
      if (seen.has(key)) continue;
      seen.add(key);
      const list = found.get(key) ?? [];
      list.push({
        target,
        repositoryName: name,
        active: f.suppression === undefined,
        ...(f.suppression?.exceptionId === undefined
          ? {}
          : { exceptionId: f.suppression.exceptionId }),
      });
      found.set(key, list);
    }
  }
  const findings = [...found.values()].flatMap((list): FoundFinding[] => {
    // The exception applies to every pipeline: the worst severity that any of them gives it.
    const [worst] = [...list].sort((a, b) => bySeverity(a.target.severity, b.target.severity));
    if (worst === undefined) return [];
    const ids = new Set(list.map((f) => f.exceptionId));
    const { exceptionId, ...rest } = worst;
    const overridden = list.some((f) => f.target.severityOverridden === true);
    return [
      {
        ...rest,
        target: { ...worst.target, ...(overridden ? { severityOverridden: true as const } : {}) },
        active: list.some((f) => f.active),
        ...(exceptionId === undefined || ids.size > 1 ? {} : { exceptionId }),
      },
    ];
  });
  findings.sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      bySeverity(a.target.severity, b.target.severity) ||
      a.target.title.localeCompare(b.target.title),
  );
  return { pipelines, findings };
}

export const findingOf = (
  findings: readonly FoundFinding[],
  file: Pick<RequestFile, 'target'>,
): FoundFinding | undefined => {
  const key = findingKey(fileTarget(file));
  return findings.find((f) => findingKey(f.target) === key);
};
