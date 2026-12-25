// The approved exceptions that AWS publishes, already downloaded by a previous step of the pipeline.
import { z } from 'zod';
import { publishedSchema, type RegisteredException } from '@shiftguard/core/governance';
import { messageOf } from './azure-devops.js';

/** What stays in the place of a revoked one, so that an old event cannot bring it back. */
const revokedSchema = z.object({ id: z.string(), revoked: z.literal(true) });

const MAX_FILES = 2000;
const MAX_BYTES = 64 * 1024;

export interface PublishedFiles {
  /** Names of the .json files of the folder. */
  list(): Promise<string[]>;
  read(name: string, maxBytes: number): Promise<string | undefined>;
}

export async function readPublished(
  files: PublishedFiles,
  fingerprints: ReadonlySet<string>,
): Promise<{ registered: RegisteredException[]; problems: string[] }> {
  const registered: RegisteredException[] = [];
  const problems: string[] = [];
  // The newest first: they are the ones that may be in force.
  const names = (await files.list()).sort((a, b) => b.localeCompare(a));
  if (names.length > MAX_FILES) {
    problems.push(`more than ${String(MAX_FILES)} published exceptions; the rest are not applied`);
  }
  for (const name of names.slice(0, MAX_FILES)) {
    try {
      const content: unknown = JSON.parse((await files.read(name, MAX_BYTES)) ?? '');
      if (revokedSchema.safeParse(content).success) continue;
      const parsed = publishedSchema.safeParse(content);
      if (!parsed.success) throw new Error('its content is not valid');
      const { requester, renewals, approvals, ...file } = parsed.data;
      if (`${file.id}.json` !== name) throw new Error('its name does not match its content');
      if (!fingerprints.has(file.target.fingerprint)) continue;
      registered.push({
        file,
        requester,
        renewals,
        approvedAt:
          approvals
            .map((a) => a.at)
            .sort()
            .at(-1) ?? '',
        approvers: approvals.map(({ stage, by }) => ({ by, name: '', stages: [stage] })),
      });
    } catch (error) {
      problems.push(`${name.slice(0, 80)} is not applied: ${messageOf(error)}`);
    }
  }
  return { registered, problems };
}
