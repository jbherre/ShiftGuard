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
  /** binary: the release asset is the executable itself (verified like an archive). */
  archive: z.enum(['tar.gz', 'zip', 'binary']),
  binary: z.string().regex(/^[a-z0-9_-]+$/),
  /** Some binaries are built against a recent glibc; checked before downloading. */
  minGlibc: z
    .string()
    .regex(/^\d+\.\d+$/)
    .optional(),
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

/** glibc version of this agent, or undefined when not on glibc (e.g. Alpine/musl, macOS). */
export function runtimeGlibc(): string | undefined {
  const report = process.report.getReport() as { header?: { glibcVersionRuntime?: string } };
  return report.header?.glibcVersionRuntime;
}

function versionAtLeast(actual: string, minimum: string): boolean {
  const [a1 = 0, a2 = 0] = actual.split('.').map(Number);
  const [m1 = 0, m2 = 0] = minimum.split('.').map(Number);
  return a1 > m1 || (a1 === m1 && a2 >= m2);
}

/** Fails early, with an actionable message, instead of a cryptic loader error from the binary. */
export function assertCompatible(
  name: ToolName,
  version: string,
  entry: PlatformEntry,
  glibc: string | undefined,
): void {
  if (entry.minGlibc === undefined) return;
  if (glibc === undefined || !versionAtLeast(glibc, entry.minGlibc)) {
    throw new Error(
      `${name} ${version} needs glibc ${entry.minGlibc} or newer; this agent has ${glibc ?? 'no glibc'}. ` +
        'Use ubuntu-latest (24.04) or a newer self-hosted image, or remove it from "tools".',
    );
  }
}
