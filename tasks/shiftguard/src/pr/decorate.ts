import type { ScanReport } from '@shiftguard/core';
import { escapeMarkdown, renderSummary } from '../report/markdown.js';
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
  const newOnly = gate.scope === 'new' ? ' new' : '';
  const description =
    gate.status === 'failed'
      ? `${String(gate.blocking)}${newOnly} blocking finding(s) at or above ${gate.threshold}`
      : gate.status === 'passed-with-issues'
        ? `Passed with ${String(report.summary.active)} finding(s) below ${gate.threshold}`
        : 'No findings';
  return { state, description, targetUrl, context: STATUS_CONTEXT };
}

const KIND_LABEL: Record<MaterialChange['kind'], string> = {
  'security-policy': 'ShiftGuard policy or exceptions',
  pipeline: 'Pipeline definitions',
  'scanner-config': 'Scanner configuration or ignore files',
  'access-control': 'Code owners or update bots',
  dependencies: 'Dependency manifests',
  infrastructure: 'Infrastructure as code and containers',
};

/** "What changed against the target branch" and "what this PR touches that needs review". */
export function contextSection(report: ScanReport, material: MaterialChange[]): string {
  const lines: string[] = [];
  const c = report.comparison;
  if (c !== undefined) {
    const scope = report.gate.scope === 'new' ? ' The gate blocks only new findings.' : '';
    lines.push(
      `**This pull request vs \`${escapeMarkdown(c.baseline.branch, 100)}\`:** 🆕 ${String(c.new)} new (${String(c.newBlocking)} at or above \`${report.gate.threshold}\`) · ✅ ${String(c.fixed)} fixed.${scope}`,
      '',
    );
  }
  const review = material.filter((m) => m.level === 'review');
  const info = material.filter((m) => m.level === 'info');
  if (review.length > 0) {
    lines.push('**⚠️ Changes that need a security review**', '');
    for (const m of review) lines.push(`- ${KIND_LABEL[m.kind]}: ${pathList(m.paths)}`);
    lines.push('');
  }
  if (info.length > 0) {
    lines.push(
      `ℹ️ Also changes ${info.map((m) => `${KIND_LABEL[m.kind].toLowerCase()} (${String(m.paths.length)})`).join(', ')}.`,
      '',
    );
  }
  return lines.join('\n');
}

function pathList(paths: string[]): string {
  const shown = paths.slice(0, 5).map((p) => `\`${escapeMarkdown(p, 120).replace(/`/g, '')}\``);
  return paths.length > 5
    ? `${shown.join(', ')} and ${String(paths.length - 5)} more`
    : shown.join(', ');
}

export function commentFor(
  report: ScanReport,
  scanErrors: string[],
  buildUrl: string,
  material: MaterialChange[] = [],
): string {
  const head = `${THREAD_MARKER}\n### 🛡️ ShiftGuard\n\n${contextSection(report, material)}`;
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
  let iterationId: number | undefined;
  try {
    iterationId = await api.latestIterationId();
    const status = statusFor(report, scanErrors.length, context.buildUrl);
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
      const content = commentFor(report, scanErrors, context.buildUrl, material);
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
