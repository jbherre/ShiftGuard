// Taking the exceptions to another ShiftGuard, or bringing them from one. The approvals do not
// travel: whoever could write the file could invent them, so each one is asked for again here.
import { exportSchema, type ExceptionExport } from '@shiftguard/core/governance';
import { daysUntil } from '@shiftguard/core/requests';
import { requestProblem, type RequestProblem } from '@shiftguard/design';
import type { RequestOptions } from '@shiftguard/api/types';
import { ApiError, type RequestDetail } from './api.js';

export type Exported = ExceptionExport['exceptions'][number];
/** Far above a real file, and low enough not to freeze the page. */
export const MAX_FILE = 5 * 1024 * 1024;

/** The most that a file can have (exportSchema). */
const MAX_EXPORTED = 1000;

/** Only what is approved and in force: the rest is of no use elsewhere. */
export function toExport(requests: readonly RequestDetail[], now: Date): ExceptionExport {
  return {
    schemaVersion: 1,
    exportedAt: now.toISOString(),
    from: 'aws',
    exceptions: requests
      .filter(isInForce)
      .slice(0, MAX_EXPORTED)
      .map((r) => ({
        schemaVersion: 1,
        ...{ id: r.id, target: r.target, draft: r.draft, createdAt: r.createdAt },
        requester: r.requester,
        approvals: r.stages.flatMap(({ stage, by, at }) =>
          by === undefined || at === undefined ? [] : [{ stage, by, at }],
        ),
      })),
  };
}

export const isInForce = ({ phase }: Pick<RequestDetail, 'phase'>): boolean =>
  phase === 'approved' || phase === 'expiring-soon';

/** Undefined when it is not a file of these, or not a whole one. */
export function readExport(text: string): ExceptionExport | undefined {
  try {
    return exportSchema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

export interface Candidate {
  entry: Exported;
  /** Where the finding is now: the one it was reported from may no longer exist. */
  pipeline?: string;
  /** Why it cannot be asked for here. */
  problem?: RequestProblem;
}

interface Repository {
  id: string;
  pipelines: readonly { pipeline: string }[];
}

/** Looks for the same finding in the same repository, and says beforehand what would be refused. */
export async function matchEntry(
  entry: Exported,
  repositories: readonly Repository[],
  options: (pipeline: string, fingerprint: string) => Promise<RequestOptions>,
  now: Date,
): Promise<Candidate> {
  const { target, draft } = entry;
  // Azure DevOps and GitHub do not distinguish capital letters in names.
  const wanted = target.repository.toLowerCase();
  const pipeline = repositories.find((r) => r.id.toLowerCase() === wanted)?.pipelines[0]?.pipeline;
  if (pipeline === undefined) return { entry, problem: 'not-found' };
  try {
    // Any pipeline of the repository answers for all of them.
    const found = await options(pipeline, target.fingerprint);
    const problem = refusalOf(found, draft, now);
    return { entry, pipeline: found.target.pipeline, ...(problem && { problem }) };
  } catch (error) {
    // Only a clear answer is about this one: anything else fails the whole reading.
    if (!(error instanceof ApiError) || ![404, 409].includes(error.status)) throw error;
    return { entry, problem: requestProblem(error.code) };
  }
}

function refusalOf(
  { current, types }: RequestOptions,
  { type, expires }: Exported['draft'],
  now: Date,
): RequestProblem | undefined {
  if (current !== undefined) {
    return current.phase === 'approved' ? 'already-approved' : 'already-open';
  }
  const allowed = types.find((x) => x.type === type);
  if (allowed === undefined) return 'secret-not-acceptable';
  const left = daysUntil(expires, now);
  if (left < 1) return 'date-in-past';
  return left > allowed.maxDays ? 'too-long' : undefined;
}
