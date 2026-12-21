import { REPORT_ATTACHMENT_TYPE, baselineFingerprints, type Baseline } from '@shiftguard/core';
import type { Fetch } from './ado-client.js';

const API_VERSION = '7.1';
const TIMEOUT_MS = 30_000;
const MAX_BUILDS = 10;
const MAX_REPORT_BYTES = 50 * 1024 * 1024;

export interface BaselineSource {
  collectionUri: string;
  projectId: string;
  definitionId: number;
  /** refs/heads/main */
  targetBranch: string;
  /** This run, never its own baseline. */
  currentBuildId: number;
}

export type BaselineTarget =
  { kind: 'ready'; source: BaselineSource } | { kind: 'skip'; reason: string };

/** Pull request builds only, from predefined variables (any repository provider). */
export function baselineSource(variable: (name: string) => string | undefined): BaselineTarget {
  if (variable('Build.Reason') !== 'PullRequest')
    return { kind: 'skip', reason: 'not a pull request build' };
  const targetBranch = variable('System.PullRequest.TargetBranch') ?? '';
  const definitionId = Number(variable('System.DefinitionId'));
  const currentBuildId = Number(variable('Build.BuildId'));
  const projectId = variable('System.TeamProjectId') ?? '';
  let url: URL;
  try {
    url = new URL(variable('System.CollectionUri') ?? '');
  } catch {
    return { kind: 'skip', reason: 'System.CollectionUri is not a URL' };
  }
  if (
    url.protocol !== 'https:' ||
    !/^refs\/heads\/[\w./-]{1,250}$/.test(targetBranch) ||
    targetBranch.includes('..') ||
    !Number.isSafeInteger(definitionId) ||
    definitionId <= 0 ||
    !Number.isSafeInteger(currentBuildId) ||
    !/^[0-9a-f-]{36}$/i.test(projectId)
  ) {
    return { kind: 'skip', reason: 'pull request variables are missing or malformed' };
  }
  return {
    kind: 'ready',
    source: {
      collectionUri: url.href.endsWith('/') ? url.href : `${url.href}/`,
      projectId,
      definitionId,
      targetBranch,
      currentBuildId,
    },
  };
}

interface BuildRef {
  id: number;
}
interface AttachmentRef {
  _links?: { self?: { href?: string } };
}

/**
 * Finds the newest completed build of the same pipeline on the target branch that published a
 * ShiftGuard report, and returns its fingerprints. Uses the job token; only talks to the
 * organization's own host and never follows redirects.
 */
export async function loadBaseline(
  source: BaselineSource,
  token: string,
  fetchFn: Fetch = fetch,
): Promise<Baseline | undefined> {
  const origin = new URL(source.collectionUri).origin;
  const get = async (url: string, maxBytes: number): Promise<unknown> => {
    if (new URL(url).origin !== origin) throw new Error('refused a URL outside the organization');
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${String(response.status)} reading the baseline`);
    const length = Number(response.headers.get('content-length') ?? '0');
    if (length > maxBytes) throw new Error('baseline report is too large');
    const text = await response.text();
    if (text.length > maxBytes) throw new Error('baseline report is too large');
    return JSON.parse(text) as unknown;
  };

  const base = `${source.collectionUri}${source.projectId}/_apis/build/builds`;
  const query = new URLSearchParams({
    definitions: String(source.definitionId),
    branchName: source.targetBranch,
    statusFilter: 'completed',
    queryOrder: 'finishTimeDescending',
    $top: String(MAX_BUILDS),
    'api-version': API_VERSION,
  });
  const builds =
    ((await get(`${base}?${query.toString()}`, 5 * 1024 * 1024)) as { value?: BuildRef[] }).value ??
    [];

  for (const build of builds) {
    if (!Number.isSafeInteger(build.id) || build.id === source.currentBuildId) continue;
    const list = (await get(
      `${base}/${String(build.id)}/attachments/${REPORT_ATTACHMENT_TYPE}?api-version=${API_VERSION}`,
      1024 * 1024,
    )) as { value?: AttachmentRef[] };
    const href = list.value?.[0]?._links?.self?.href;
    if (href === undefined) continue;
    const report = await get(href, MAX_REPORT_BYTES);
    const fingerprints = baselineFingerprints(report);
    if (fingerprints === undefined) continue;
    const generatedAt = (report as { generatedAt?: unknown }).generatedAt;
    return {
      buildId: build.id,
      branch: source.targetBranch.replace(/^refs\/heads\//, ''),
      generatedAt: typeof generatedAt === 'string' ? generatedAt.slice(0, 40) : '',
      fingerprints,
    };
  }
  return undefined;
}
