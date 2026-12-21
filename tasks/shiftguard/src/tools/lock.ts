import { z } from 'zod';
import { TOOLS, type ToolName } from '@shiftguard/core';
import lockJson from '../../tools.lock.json' with { type: 'json' };

const platformEntry = z.strictObject({
  url: z
    .url({ protocol: /^https$/ })
    .refine(
      (u) => u.startsWith('https://github.com/'),
      'Scanner downloads must come from github.com releases',
    ),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  archive: z.enum(['tar.gz', 'zip']),
  binary: z.string().regex(/^[a-z0-9_-]+$/),
});

const lockSchema = z.object({
  tools: z.record(
    z.enum(TOOLS),
    z.strictObject({
      version: z.string().regex(/^\d+\.\d+\.\d+$/),
      platforms: z.record(z.string(), platformEntry),
    }),
  ),
});

export type PlatformEntry = z.infer<typeof platformEntry>;
export type ToolsLock = z.infer<typeof lockSchema>;

/** The lock file is bundled into the task, so it cannot be swapped on the agent. */
export const TOOLS_LOCK: ToolsLock = lockSchema.parse(lockJson);

export function platformKey(
  platform: string = process.platform,
  arch: string = process.arch,
): string {
  return `${platform}-${arch}`;
}

export function resolveToolEntry(
  name: ToolName,
  key: string = platformKey(),
  lock: ToolsLock = TOOLS_LOCK,
): { version: string; entry: PlatformEntry } {
  const tool = lock.tools[name];
  const entry = tool.platforms[key];
  if (entry === undefined) {
    const supported = Object.keys(tool.platforms).join(', ');
    throw new Error(
      `${name} ${tool.version} is not available for ${key}. Supported agents: ${supported}`,
    );
  }
  return { version: tool.version, entry };
}
