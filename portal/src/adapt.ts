// From what the API answers to what the shared components draw.
import type {
  FindingSummary,
  FindingsPage,
  Overview,
  PipelineDetail,
  PipelineRow,
  RepositorySummary,
} from '@shiftguard/api/types';
import type { FindingView, FixGroup, Lane } from '@shiftguard/design';

type RepositoryLane = Overview['lanes'][number];
type PipelineLane = PipelineDetail['lane'];

interface Named {
  pipeline: string;
  source?: PipelineRow['source'] | undefined;
}

/** Organization/project/definition id. The name comes with reports of version 1.6 or later. */
export const pipelineName = (p: Named): string =>
  p.source?.pipeline ?? p.pipeline.split('/').slice(-2).join(' #');

export type Names = ReadonlyMap<string, string>;
export const namesOf = (pipelines: readonly Named[]): Names =>
  new Map(pipelines.map((p) => [p.pipeline, pipelineName(p)]));

/** Without a name in its reports, a repository goes by its only pipeline. */
export const repositoryName = (r: Pick<RepositorySummary, 'name' | 'pipelines'>): string =>
  r.name ?? r.pipelines.map(pipelineName).join(', ');

export const repositoryNames = (list: readonly RepositorySummary[]): Names =>
  new Map(list.map((r) => [r.id, repositoryName(r)]));

export function toRepositoryLane(
  lane: RepositoryLane | Omit<RepositoryLane, 'cells' | 'closes' | 'hidden'>,
  sub?: string,
): Lane {
  return {
    // The list needs no cells: only what the row says.
    ...{ cells: [], hidden: { blocking: 0, passing: 0 }, closes: {}, ...lane },
    label: repositoryName(lane),
    sub,
    total: lane.active,
  };
}

export function toLane(lane: PipelineLane, sub?: string): Lane {
  return {
    id: lane.pipeline,
    label: pipelineName(lane),
    sub,
    cells: lane.cells,
    hidden: lane.hidden,
    closes: lane.closes,
    blocking: lane.blocking,
    total: lane.active,
    scannerFailed: lane.gate === 'failed' && lane.blocking === 0,
  };
}

/** A fingerprint is unique inside a pipeline only: the id carries both, also in the address. */
export const findingId = (pipeline: string, fingerprint: string) => `${pipeline}~${fingerprint}`;

export function parseFindingId(id: string): { pipeline: string; fingerprint: string } | undefined {
  const at = id.lastIndexOf('~');
  const fingerprint = id.slice(at + 1);
  return at > 0 && /^[a-f0-9]{32}$/.test(fingerprint)
    ? { pipeline: id.slice(0, at), fingerprint }
    : undefined;
}

/** Fields a stored finding may lack: a summary has them all, a detail only the ones it has. */
type ApiFinding = Pick<
  FindingSummary,
  'pipeline' | 'fingerprint' | 'status' | 'severity' | 'tool' | 'ruleId' | 'title' | 'blocks'
> & { [K in keyof FindingSummary]?: FindingSummary[K] | undefined } & {
  reopenedAt?: string | undefined;
};

export function toView(f: ApiFinding, names: Names): FindingView {
  return {
    ...f,
    id: findingId(f.pipeline, f.fingerprint),
    repository: f.repository === undefined ? undefined : (names.get(f.repository) ?? f.repository),
  };
}

export function toGroups(pages: readonly FindingsPage[], names: Names): FixGroup[] {
  return pages.flatMap((page) =>
    'groups' in page
      ? page.groups.map((g) => ({ ...g, items: g.items.map((f) => toView(f, names)) }))
      : [],
  );
}

export const toViews = (pages: readonly FindingsPage[], names: Names): FindingView[] =>
  pages.flatMap((page) => ('items' in page ? page.items.map((f) => toView(f, names)) : []));

/** The list needs no cells: only what the row says. */
export const summaryLane = (p: PipelineRow): Lane => ({
  id: p.pipeline,
  label: pipelineName(p),
  cells: [],
  hidden: { blocking: 0, passing: 0 },
  closes: {},
  blocking: p.blocking,
  total: p.active,
  scannerFailed: p.gate === 'failed' && p.blocking === 0,
});
