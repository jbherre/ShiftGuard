import type { ScanReport } from '@shiftguard/core';
import { escapeMarkdown, renderSummary } from '../report/markdown.js';
import { TEXTS, type Language, type Texts } from '../report/texts.js';
import type { PullRequestContext, PullRequestMode } from './context.js';
import { classifyChanges, type MaterialChange } from './material.js';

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
  /** Files changed by the whole pull request (latest iteration against the target). */
  changedFiles(iterationId: number): Promise<string[]>;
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
  language: Language = 'en',
): PullRequestStatus {
  const t = TEXTS[language];
  const { gate } = report;
  if (scanErrors > 0) {
    return {
      state: 'error',
      description: t.scanFailed,
      targetUrl,
      context: STATUS_CONTEXT,
    };
  }
  const state = gate.status === 'failed' ? 'failed' : 'succeeded';
  const description =
    gate.status === 'failed'
      ? t.prBlocking(gate.blocking, gate.threshold, gate.scope === 'new')
      : gate.status === 'passed-with-issues'
        ? t.prIssues(report.summary.active, gate.threshold)
        : t.prClean;
  return { state, description, targetUrl, context: STATUS_CONTEXT };
}

/** "What changed against the target branch" and "what this PR touches that needs review". */
export function contextSection(
  report: ScanReport,
  material: MaterialChange[],
  language: Language = 'en',
): string {
  const t = TEXTS[language];
  const lines: string[] = [];
  const c = report.comparison;
  if (c !== undefined) {
    const scope = report.gate.scope === 'new' ? ` ${t.onlyNew}` : '';
    lines.push(
      `**${t.versus(escapeMarkdown(c.baseline.branch, 100))}** ${t.compared(c.new, c.newBlocking, report.gate.threshold, c.fixed)}${scope}`,
      '',
    );
  }
  const review = material.filter((m) => m.level === 'review');
  const info = material.filter((m) => m.level === 'info');
  if (review.length > 0) {
    lines.push(`**${t.review}**`, '');
    for (const m of review) lines.push(`- ${t.kinds[m.kind]}: ${pathList(m.paths, t)}`);
    lines.push('');
  }
  if (info.length > 0) {
    lines.push(
      t.alsoChanges(
        info.map((m) => `${t.kinds[m.kind].toLowerCase()} (${String(m.paths.length)})`).join(', '),
      ),
      '',
    );
  }
  return lines.join('\n');
}

function pathList(paths: string[], t: Texts): string {
  const shown = paths.slice(0, 5).map((p) => `\`${escapeMarkdown(p, 120).replace(/`/g, '')}\``);
  return paths.length > 5 ? `${shown.join(', ')} ${t.more(paths.length - 5)}` : shown.join(', ');
}

export function commentFor(
  report: ScanReport,
  scanErrors: string[],
  buildUrl: string,
  material: MaterialChange[] = [],
  language: Language = 'en',
): string {
  const t = TEXTS[language];
  const head = `${THREAD_MARKER}\n### 🛡️ ShiftGuard\n\n${contextSection(report, material, language)}`;
  const errors = scanErrors.length === 0 ? '' : `> ${t.incomplete(scanErrors.length)}\n\n`;
  const foot = `\n\n[${t.openReport}](${buildUrl}) · ${t.updated}`;
  let body = renderSummary(report, language).replace(t.openTab, '');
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
  language: Language = 'en',
): Promise<string[]> {
  const problems: string[] = [];
  let iterationId: number | undefined;
  try {
    iterationId = await api.latestIterationId();
    const status = statusFor(report, scanErrors.length, context.buildUrl, language);
    await api.postStatus(iterationId === undefined ? status : { ...status, iterationId });
  } catch (error) {
    problems.push(`status: ${describe(error)}`);
  }
  if (mode === 'comment-and-status') {
    let material: MaterialChange[] = [];
    if (iterationId !== undefined) {
      try {
        material = classifyChanges(await api.changedFiles(iterationId), report.policy.configFile);
      } catch (error) {
        problems.push(`changed files: ${describe(error)}`);
      }
    }
    try {
      const content = commentFor(report, scanErrors, context.buildUrl, material, language);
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
