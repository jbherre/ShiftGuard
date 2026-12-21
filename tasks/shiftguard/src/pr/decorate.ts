import type { ScanReport } from '@shiftguard/core';
import { renderSummary } from '../report/markdown.js';
import type { PullRequestContext, PullRequestMode } from './context.js';

/** Marks ShiftGuard's own summary thread so later runs update it instead of adding one. */
export const THREAD_MARKER = '<!-- shiftguard:summary -->';
/** Required-status name for branch policies: genre/name = shiftguard/gate. */
export const STATUS_CONTEXT = { genre: 'shiftguard', name: 'gate' } as const;

const MAX_COMMENT = 60_000;

interface Comment {
  id: number;
  content?: string;
  author?: { id?: string };
  isDeleted?: boolean;
}
export interface Thread {
  id: number;
  status?: string;
  isDeleted?: boolean;
  comments?: Comment[];
}

export interface PullRequestApi {
  /** Identity of the pipeline token (the build service). */
  selfId(): Promise<string>;
  listThreads(): Promise<Thread[]>;
  createThread(content: string, status: ThreadStatus): Promise<void>;
  updateComment(threadId: number, commentId: number, content: string): Promise<void>;
  setThreadStatus(threadId: number, status: ThreadStatus): Promise<void>;
  latestIterationId(): Promise<number | undefined>;
  postStatus(status: PullRequestStatus): Promise<void>;
}

export type ThreadStatus = 'active' | 'closed';

export interface PullRequestStatus {
  state: 'succeeded' | 'failed' | 'error';
  description: string;
  targetUrl: string;
  iterationId?: number;
  context: typeof STATUS_CONTEXT;
}

export function statusFor(
  report: ScanReport,
  scanErrors: number,
  targetUrl: string,
): PullRequestStatus {
  const { gate } = report;
  if (scanErrors > 0) {
    return {
      state: 'error',
      description: 'ShiftGuard could not complete the scan',
      targetUrl,
      context: STATUS_CONTEXT,
    };
  }
  const state = gate.status === 'failed' ? 'failed' : 'succeeded';
  const description =
    gate.status === 'failed'
      ? `${String(gate.blocking)} blocking finding(s) at or above ${gate.threshold}`
      : gate.status === 'passed-with-issues'
        ? `Passed with ${String(report.summary.active)} finding(s) below ${gate.threshold}`
        : 'No findings';
  return { state, description, targetUrl, context: STATUS_CONTEXT };
}

export function commentFor(report: ScanReport, scanErrors: string[], buildUrl: string): string {
  const head = `${THREAD_MARKER}\n### 🛡️ ShiftGuard\n\n`;
  const errors =
    scanErrors.length === 0
      ? ''
      : `> ❗ The scan did not complete (fail-closed): ${String(scanErrors.length)} error(s). See the pipeline log.\n\n`;
  const foot = `\n\n[Open the full report](${buildUrl}) · Updated on every run of this pull request.`;
  let body = renderSummary(report).replace(
    'Open the **ShiftGuard** tab of this run for the full, filterable list.',
    '',
  );
  const room = MAX_COMMENT - head.length - errors.length - foot.length;
  if (body.length > room) body = `${body.slice(0, room - 1)}…`;
  return `${head}${errors}${body.trimEnd()}${foot}`;
}

/** The thread stays open while something blocks the merge, and resolves itself when fixed. */
export function threadStatusFor(report: ScanReport, scanErrors: number): ThreadStatus {
  return scanErrors > 0 || report.gate.status === 'failed' ? 'active' : 'closed';
}

export function findOwnThread(
  threads: Thread[],
  selfId: string,
): { thread: Thread; comment: Comment } | undefined {
  for (const thread of threads) {
    if (thread.isDeleted === true) continue;
    const first = thread.comments?.[0];
    if (first === undefined || first.isDeleted === true) continue;
    // Only our own comment: anyone could paste the marker into theirs.
    if (first.author?.id?.toLowerCase() !== selfId.toLowerCase()) continue;
    if (first.content?.startsWith(THREAD_MARKER) === true) return { thread, comment: first };
  }
  return undefined;
}

/**
 * Posts the status and creates or refreshes ShiftGuard's summary thread.
 * Never throws for the caller to fail the build: decoration is best effort, the gate is not.
 */
export async function decoratePullRequest(
  api: PullRequestApi,
  mode: Exclude<PullRequestMode, 'off'>,
  context: PullRequestContext,
  report: ScanReport,
  scanErrors: string[],
): Promise<string[]> {
  const problems: string[] = [];
  try {
    const iterationId = await api.latestIterationId();
    const status = statusFor(report, scanErrors.length, context.buildUrl);
    await api.postStatus(iterationId === undefined ? status : { ...status, iterationId });
  } catch (error) {
    problems.push(`status: ${describe(error)}`);
  }
  if (mode === 'comment-and-status') {
    try {
      const content = commentFor(report, scanErrors, context.buildUrl);
      const threadStatus = threadStatusFor(report, scanErrors.length);
      const own = findOwnThread(await api.listThreads(), await api.selfId());
      if (own === undefined) {
        await api.createThread(content, threadStatus);
      } else {
        if (own.comment.content !== content)
          await api.updateComment(own.thread.id, own.comment.id, content);
        if (own.thread.status !== threadStatus)
          await api.setThreadStatus(own.thread.id, threadStatus);
      }
    } catch (error) {
      problems.push(`comment: ${describe(error)}`);
    }
  }
  return problems;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
