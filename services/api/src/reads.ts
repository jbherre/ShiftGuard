// What the pages ask for, over any store. No Node or AWS here: the public demo runs this same code
// in the browser, with the sample.
import { HttpError } from './errors.js';
import {
  findingDetail,
  findingsQuery,
  overview,
  pipelineDetail,
  repositoryDetail,
  repositoryList,
  selectFindings,
  type FindingRow,
  type PipelineRow,
  type ScanRow,
} from './queries.js';
import { groupByRepository, repositoryOf } from './repositories.js';

/** What the pages show: the real tables, or the sample. */
export interface DataStore {
  listPipelines: () => Promise<PipelineRow[]>;
  /** Newest first. */
  listScans: (pipeline: string, limit: number) => Promise<ScanRow[]>;
  listFindings: (pipeline: string) => Promise<FindingRow[]>;
  getFinding: (pipeline: string, fingerprint: string) => Promise<FindingRow | undefined>;
}

export interface ReadDeps {
  store: DataStore;
  now: () => Date;
}

const SCANS_PER_PIPELINE = 100;

export const READS: Record<string, (deps: ReadDeps, query: URLSearchParams) => Promise<unknown>> = {
  '/api/overview': getOverview,
  '/api/repositories': getRepositories,
  '/api/repository': getRepository,
  '/api/pipelines': async ({ store }) => ({ items: await store.listPipelines() }),
  '/api/pipeline': getPipeline,
  '/api/scans': getScans,
  '/api/findings': getFindings,
  '/api/finding': getFinding,
};

async function getOverview({ store, now }: ReadDeps) {
  const pipelines = await store.listPipelines();
  const [findings, scans] = await Promise.all([
    Promise.all(pipelines.map((p) => store.listFindings(p.pipeline))),
    Promise.all(pipelines.map((p) => store.listScans(p.pipeline, SCANS_PER_PIPELINE))),
  ]);
  return overview(pipelines, findings.flat(), scans.flat(), now());
}

function pipelineParam(query: URLSearchParams): string {
  const pipeline = query.get('pipeline') ?? '';
  if (pipeline === '' || pipeline.length > 300) throw new HttpError(400, 'invalid-query');
  return pipeline;
}

async function getPipeline({ store }: ReadDeps, query: URLSearchParams) {
  const id = pipelineParam(query);
  const pipeline = (await store.listPipelines()).find((p) => p.pipeline === id);
  if (pipeline === undefined) throw new HttpError(404, 'not-found');
  const [findings, scans] = await Promise.all([
    store.listFindings(id),
    store.listScans(id, SCANS_PER_PIPELINE),
  ]);
  return pipelineDetail(pipeline, findings, scans);
}

async function getScans({ store }: ReadDeps, query: URLSearchParams) {
  return { items: await store.listScans(pipelineParam(query), SCANS_PER_PIPELINE) };
}

async function getFindings({ store }: ReadDeps, query: URLSearchParams) {
  const wanted = findingsQuery.safeParse(Object.fromEntries(query));
  if (!wanted.success) throw new HttpError(400, 'invalid-query');
  const { pipeline, repository } = wanted.data;
  const pipelines = (await store.listPipelines()).filter(
    (p) =>
      (pipeline === undefined || p.pipeline === pipeline) &&
      (repository === undefined || repositoryOf(p).id === repository),
  );
  const rows = await findingsOf(store, pipelines);
  // One pipeline: its own state. Otherwise each problem once, whatever pipelines have it.
  if (pipeline !== undefined) return selectFindings(rows, wanted.data, pipelines);
  const merged = groupByRepository(pipelines, rows).flatMap((g) => g.findings);
  return selectFindings(merged, wanted.data, pipelines, (f) => f['stops'] === true);
}

async function findingsOf(store: DataStore, pipelines: readonly PipelineRow[]) {
  return (await Promise.all(pipelines.map((p) => store.listFindings(p.pipeline)))).flat();
}

async function getRepositories({ store }: ReadDeps) {
  const pipelines = await store.listPipelines();
  return { items: repositoryList(pipelines, await findingsOf(store, pipelines)) };
}

/** The pipelines of one repository and what they found, or 404. */
async function loadRepository(store: DataStore, all: readonly PipelineRow[], id: string) {
  const pipelines = all.filter((p) => repositoryOf(p).id === id);
  const [group] = groupByRepository(pipelines, await findingsOf(store, pipelines));
  if (group === undefined) throw new HttpError(404, 'not-found');
  return group;
}

async function getRepository({ store }: ReadDeps, query: URLSearchParams) {
  const id = query.get('id') ?? '';
  if (id === '' || id.length > 600) throw new HttpError(400, 'invalid-query');
  return repositoryDetail(await loadRepository(store, await store.listPipelines(), id));
}

async function getFinding({ store }: ReadDeps, query: URLSearchParams) {
  const fingerprint = query.get('fingerprint') ?? '';
  if (!/^[a-f0-9]{32}$/.test(fingerprint)) throw new HttpError(400, 'invalid-query');
  const pipeline = pipelineParam(query);
  const [finding, pipelines] = await Promise.all([
    store.getFinding(pipeline, fingerprint),
    store.listPipelines(),
  ]);
  const from = pipelines.find((p) => p.pipeline === pipeline);
  if (finding === undefined || from === undefined) throw new HttpError(404, 'not-found');
  const group = await loadRepository(store, pipelines, repositoryOf(from).id);
  return findingDetail(finding, group, from);
}
