import { getClient } from 'azure-devops-extension-api';
import {
  BuildQueryOrder,
  BuildReason,
  BuildRestClient,
  BuildStatus,
  type Build,
} from 'azure-devops-extension-api/Build';
import { loadReports } from '../build-tab/load.js';
import type { PipelineRun } from '../shared/hub.js';

/** Bounds keep the hub fast and the number of API calls predictable. */
export const LIMITS = {
  days: 60,
  buildsPerPipeline: 10,
  pipelines: 30,
  concurrency: 6,
} as const;

export interface HubData {
  runs: PipelineRun[];
  errors: string[];
}

/**
 * Reads the ShiftGuard reports of recent completed builds (not pull request validations) with
 * the signed-in user's own session (scope vso.build). Pipelines whose latest build has no
 * ShiftGuard report are left out after one request.
 */
export async function loadHubData(project: string, now = new Date()): Promise<HubData> {
  const client = getClient(BuildRestClient);
  const since = new Date(now.getTime() - LIMITS.days * 86_400_000);
  const builds = await client.getBuilds(
    project,
    undefined,
    undefined,
    undefined,
    since,
    undefined,
    undefined,
    undefined,
    BuildStatus.Completed,
    undefined,
    undefined,
    undefined,
    LIMITS.pipelines * LIMITS.buildsPerPipeline,
    undefined,
    LIMITS.buildsPerPipeline,
    undefined,
    BuildQueryOrder.FinishTimeDescending,
  );

  const byDefinition = new Map<number, Build[]>();
  for (const build of builds) {
    if ((build.reason & BuildReason.PullRequest) !== 0) continue;
    const list = byDefinition.get(build.definition.id) ?? [];
    list.push(build);
    byDefinition.set(build.definition.id, list);
  }
  const definitions = [...byDefinition.values()].slice(0, LIMITS.pipelines);
  const errors: string[] = [];
  const runs: PipelineRun[] = [];

  const read = async (build: Build): Promise<PipelineRun | undefined> => {
    try {
      const { reports, errors: problems } = await loadReports(project, build.id);
      errors.push(...problems.map((p) => `${build.definition.name} #${build.buildNumber}: ${p}`));
      const first = reports[0];
      return first === undefined ? undefined : toRun(build, first.report);
    } catch (error) {
      errors.push(
        `${build.definition.name} #${build.buildNumber}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
  };

  // First the latest build of each pipeline: pipelines without ShiftGuard stop here.
  const latest = await pool(definitions, (list) =>
    list[0] === undefined ? Promise.resolve(undefined) : read(list[0]),
  );
  const rest: Build[] = [];
  latest.forEach((run, i) => {
    if (run === undefined) return;
    runs.push(run);
    rest.push(...(definitions[i]?.slice(1) ?? []));
  });
  for (const run of await pool(rest, read)) if (run !== undefined) runs.push(run);
  return { runs, errors };
}

/** Queues a run of the pipeline on its default branch (scope vso.build_execute). */
export async function queuePipeline(
  project: string,
  definitionId: number,
): Promise<string | undefined> {
  const client = getClient(BuildRestClient);
  const build = await client.queueBuild({ definition: { id: definitionId } } as Build, project);
  return httpsLink(build);
}

function toRun(build: Build, report: PipelineRun['report']): PipelineRun {
  const url = httpsLink(build);
  return {
    definitionId: build.definition.id,
    definitionName: build.definition.name,
    buildId: build.id,
    buildNumber: build.buildNumber,
    branch: build.sourceBranch.replace(/^refs\/heads\//, ''),
    finishTime: new Date(build.finishTime).toISOString(),
    ...(url === undefined ? {} : { url }),
    report,
  };
}

function httpsLink(build: Build): string | undefined {
  const href = (build._links as { web?: { href?: string } } | undefined)?.web?.href;
  return href?.startsWith('https://') === true ? href : undefined;
}

/** Runs fn over items with at most LIMITS.concurrency requests in flight; keeps order. */
async function pool<T, R>(items: readonly T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIMITS.concurrency, items.length) }, worker));
  return out;
}
