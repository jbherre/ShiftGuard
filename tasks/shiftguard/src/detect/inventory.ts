import { constants, type Dirent } from 'node:fs';
import { open, opendir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ApplicabilityMatcher,
  CONTENT_HINT_BYTES,
  type ToolName,
  type ToolSelection,
} from '@shiftguard/core';

/** Folders that hold third-party or generated content, not the project's own files. */
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'bower_components',
  '.terraform',
  '.venv',
  'venv',
  '__pycache__',
  '.tox',
  '.gradle',
  '.idea',
  '.vscode',
]);

export const MAX_INVENTORY_ENTRIES = 200_000;

export interface DetectResult extends ToolSelection {
  /** False when the walk could not finish: every candidate is then selected (fail-safe). */
  complete: boolean;
  warning?: string;
}

/**
 * Auto mode: walks the repository (no symlinks, bounded) and keeps the candidate tools
 * that have something to scan. Any doubt runs the tool: an unreadable tree or a tree that
 * is too large never makes ShiftGuard skip a scanner.
 */
export async function detectApplicableTools(
  root: string,
  candidates: readonly ToolName[],
  exclude: readonly string[],
  maxEntries = MAX_INVENTORY_ENTRIES,
): Promise<DetectResult> {
  const matcher = new ApplicabilityMatcher(candidates, exclude);
  const runAll = (warning: string): DetectResult => ({
    selected: [...candidates],
    skipped: [],
    evidence: {},
    complete: false,
    warning,
  });

  let seen = 0;
  const queue: string[] = [''];
  try {
    while (queue.length > 0 && !matcher.done) {
      const rel = queue.shift() ?? '';
      const dir = await opendir(rel === '' ? root : join(root, rel));
      for await (const entry of dir as AsyncIterable<Dirent>) {
        seen += 1;
        if (seen > maxEntries) {
          return runAll(
            `Repository has more than ${String(maxEntries)} entries; running every tool`,
          );
        }
        const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) queue.push(path);
        } else if (entry.isFile()) {
          await matcher.consider(path, () => readHead(join(root, path)));
        }
        // Symlinks and special files are ignored: they never decide what runs.
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return runAll(`Could not list the repository (${message}); running every tool`);
  }
  return { ...matcher.result(), complete: true };
}

/** First bytes of a regular file, without following symlinks; undefined if unreadable. */
async function readHead(path: string): Promise<string | undefined> {
  let handle;
  try {
    // O_NONBLOCK: a file swapped for a FIFO after the listing must not hang the task.
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    if (!(await handle.stat()).isFile()) return undefined;
    const buffer = Buffer.alloc(CONTENT_HINT_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}
