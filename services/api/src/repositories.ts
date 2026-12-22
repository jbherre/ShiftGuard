// The repository is where the vulnerable code is: findings of every pipeline that scans it, once.
import { isFailThreshold, meetsThreshold } from '@shiftguard/core/severity';
import type { FindingRow, PipelineRow } from './queries.js';

export interface RepositoryInfo {
  id: string;
  /** Missing when its reports do not say it (extension older than 1.6). */
  name?: string;
  project: string;
}

interface Origin {
  pipeline: string;
  source?: PipelineRow['source'] | undefined;
}

export function repositoryOf({ pipeline, source }: Origin): RepositoryInfo {
  const project = pipeline.split('/').slice(0, 2).join('/');
  const name = source?.repository;
  // Alone in its group: joining it with others would be a guess.
  if (name === undefined) return { id: `?${pipeline}`, project };
  // A GitHub repository is the same one from any project that builds it.
  const id = source?.provider === 'github' ? `github.com/${name}` : `${project}/${name}`;
  return { id, name, project };
}

const path = (value: string) => value.split('/').map(encodeURIComponent).join('/');

/** The line in the exact commit that was scanned. The host is fixed and every part is escaped. */
export function codeUrl(from: Origin, f: FindingRow): string | undefined {
  if (f.codeUrl !== undefined) return f.codeUrl;
  const { repository, provider, commit } = from.source ?? {};
  // What is fixed is no longer in the latest commit.
  if (f.file === undefined || f.status === 'fixed') return undefined;
  if (repository === undefined || commit === undefined) return undefined;
  const file = f.file.replace(/^\.?\/+/, '');
  if (provider === 'github') {
    const line = f.startLine === undefined ? '' : `#L${String(f.startLine)}`;
    return `https://github.com/${path(repository)}/blob/${commit}/${path(file)}${line}`;
  }
  if (provider !== 'azure-repos') return undefined;
  const [org = '', project = ''] = from.pipeline.split('/');
  const query = new URLSearchParams({ path: `/${file}`, version: `GC${commit}` });
  if (f.startLine !== undefined) {
    query.set('line', String(f.startLine));
    query.set('lineEnd', String(f.startLine + 1));
    query.set('lineStartColumn', '1');
    query.set('lineEndColumn', '1');
  }
  return `https://dev.azure.com/${path(org)}/${path(project)}/_git/${encodeURIComponent(repository)}?${query.toString().replaceAll('+', '%20')}`;
}

export interface RepositoryFinding extends FindingRow {
  repository: string;
  /** Every pipeline that has it in this state. */
  pipelines: string[];
  /** Whether it stops the build of any of them. */
  stops: boolean;
}

export interface RepositoryGroup {
  info: RepositoryInfo;
  pipelines: PipelineRow[];
  findings: RepositoryFinding[];
  blocks: (f: FindingRow) => boolean;
}

const STATUS = { active: 0, suppressed: 1, fixed: 2 } as const;
const since = (f: FindingRow) => f.reopenedAt ?? f.firstSeen;

export function groupByRepository(
  pipelines: readonly PipelineRow[],
  rows: readonly FindingRow[],
): RepositoryGroup[] {
  const groups = new Map<string, RepositoryGroup>();
  const home = new Map<string, { group: RepositoryGroup; threshold: string }>();
  for (const p of pipelines) {
    const info = repositoryOf(p);
    const group = groups.get(info.id) ?? {
      info,
      pipelines: [],
      findings: [],
      blocks: (f: FindingRow) => f['stops'] === true,
    };
    group.pipelines.push(p);
    groups.set(info.id, group);
    home.set(p.pipeline, { group, threshold: p.threshold });
  }

  const copies = new Map<RepositoryGroup, Map<string, RepositoryFinding[]>>();
  for (const f of rows) {
    const at = home.get(f.pipeline);
    if (at === undefined) continue;
    const { group, threshold } = at;
    const stops =
      f.status === 'active' && isFailThreshold(threshold) && meetsThreshold(f.severity, threshold);
    const same = copies.get(group) ?? new Map<string, RepositoryFinding[]>();
    copies.set(group, same);
    const list = same.get(f.fingerprint) ?? [];
    list.push({ ...f, repository: group.info.id, pipelines: [f.pipeline], stops });
    same.set(f.fingerprint, list);
  }
  for (const [group, same] of copies) {
    for (const list of same.values()) {
      // Still open in one pipeline is open; then the one that stops a build, then the oldest.
      list.sort(
        (a, b) =>
          STATUS[a.status] - STATUS[b.status] ||
          Number(b.stops) - Number(a.stops) ||
          since(a).localeCompare(since(b)),
      );
      const [first] = list;
      if (first === undefined) continue;
      const pipelinesWithIt = list.filter((f) => f.status === first.status).map((f) => f.pipeline);
      group.findings.push({ ...first, pipelines: pipelinesWithIt });
    }
  }
  return [...groups.values()];
}
