/** Where a pull request decoration goes, read from predefined pipeline variables. */
export interface PullRequestContext {
  /** https://dev.azure.com/org/ (System.CollectionUri), always https. */
  collectionUri: string;
  projectId: string;
  repositoryId: string;
  pullRequestId: number;
  /** Link to this run's ShiftGuard tab. */
  buildUrl: string;
}

export type PullRequestMode = 'comment-and-status' | 'status' | 'off';

export type ContextResult =
  | { kind: 'ready'; mode: Exclude<PullRequestMode, 'off'>; context: PullRequestContext }
  | { kind: 'skip'; reason: string };

/**
 * Decides whether this run can decorate a pull request. Only Azure Repos PR builds:
 * other providers need their own credentials, which ShiftGuard never asks for.
 */
export function pullRequestContext(
  mode: PullRequestMode,
  variable: (name: string) => string | undefined,
): ContextResult {
  if (mode === 'off') return { kind: 'skip', reason: 'disabled by the pullRequest input' };
  if (variable('Build.Reason') !== 'PullRequest') {
    return { kind: 'skip', reason: 'not a pull request build' };
  }
  const provider = variable('Build.Repository.Provider');
  if (provider !== 'TfsGit') {
    return {
      kind: 'skip',
      reason: `repository provider ${provider ?? 'unknown'} (only Azure Repos is supported)`,
    };
  }
  const id = Number(variable('System.PullRequest.PullRequestId'));
  const collection = variable('System.CollectionUri') ?? '';
  const projectId = variable('System.TeamProjectId') ?? '';
  const repositoryId = variable('Build.Repository.ID') ?? '';
  const buildId = variable('Build.BuildId') ?? '';
  let url: URL;
  try {
    url = new URL(collection);
  } catch {
    return { kind: 'skip', reason: 'System.CollectionUri is not a URL' };
  }
  if (
    url.protocol !== 'https:' ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    !GUID.test(projectId) ||
    !GUID.test(repositoryId) ||
    !/^\d+$/.test(buildId)
  ) {
    return { kind: 'skip', reason: 'pull request variables are missing or malformed' };
  }
  const collectionUri = url.href.endsWith('/') ? url.href : `${url.href}/`;
  return {
    kind: 'ready',
    mode,
    context: {
      collectionUri,
      projectId,
      repositoryId,
      pullRequestId: id,
      buildUrl: `${collectionUri}${projectId}/_build/results?buildId=${buildId}&view=${TAB_VIEW}`,
    },
  };
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Full contribution id of the results tab: publisher.extension.contribution. */
const TAB_VIEW = 'jcbherre.shiftguard.shiftguard-build-tab';
