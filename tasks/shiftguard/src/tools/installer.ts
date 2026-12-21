import { chmod, readdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { ToolName } from '@shiftguard/core';
import { sha256File } from './hash.js';
import {
  assertCompatible,
  resolveToolEntry,
  runtimeGlibc,
  TOOLS_LOCK,
  type PlatformEntry,
  type ToolsLock,
} from './lock.js';

/** Side effects of the installer, injectable for tests. Defaults use azure-pipelines-tool-lib. */
export interface InstallerDeps {
  findCached(tool: string, version: string): string | undefined;
  download(url: string): Promise<string>;
  cacheFile(file: string, fileName: string, tool: string, version: string): Promise<string>;
  extract(archive: string, kind: PlatformEntry['archive']): Promise<string>;
  log(message: string): void;
  warn(message: string): void;
}

export interface InstalledTool {
  name: ToolName;
  version: string;
  path: string;
}

export class ChecksumMismatchError extends Error {
  constructor(tool: string, expected: string, actual: string) {
    super(
      `Checksum mismatch for ${tool}: expected ${expected}, got ${actual}. Refusing to run it.`,
    );
    this.name = 'ChecksumMismatchError';
  }
}

/**
 * Makes a pinned scanner available. The *archive* is cached (not the extracted files), and
 * its SHA-256 is verified on every run, including cache hits: a tampered cache on a
 * self-hosted agent is detected, discarded and replaced by a fresh verified download.
 */
export async function installTool(
  name: ToolName,
  deps: InstallerDeps,
  platform?: string,
  lock: ToolsLock = TOOLS_LOCK,
  glibc: string | undefined = runtimeGlibc(),
): Promise<InstalledTool> {
  const { version, entry } = resolveToolEntry(name, platform, lock);
  assertCompatible(name, version, entry, glibc);
  const cacheName = `shiftguard-${name}`;
  const fileName = basename(new URL(entry.url).pathname);

  let archive: string | undefined;
  const cachedDir = deps.findCached(cacheName, version);
  if (cachedDir !== undefined) {
    const candidate = join(cachedDir, fileName);
    const actual = await sha256File(candidate).catch(() => 'unreadable');
    if (actual === entry.sha256) {
      deps.log(`${name} ${version}: verified cached archive`);
      archive = candidate;
    } else {
      deps.warn(
        `${name} ${version}: cached archive failed verification (${actual}); downloading again`,
      );
    }
  }

  if (archive === undefined) {
    deps.log(`${name} ${version}: downloading ${entry.url}`);
    const downloaded = await deps.download(entry.url);
    const actual = await sha256File(downloaded);
    if (actual !== entry.sha256) {
      await rm(downloaded, { force: true });
      throw new ChecksumMismatchError(name, entry.sha256, actual);
    }
    deps.log(`${name} ${version}: sha256 verified`);
    archive = join(await deps.cacheFile(downloaded, fileName, cacheName, version), fileName);
  }

  const extracted = await deps.extract(archive, entry.archive);
  const binary = await findFile(extracted, entry.binary, 3);
  if (binary === undefined) {
    throw new Error(`${name} archive does not contain the expected binary "${entry.binary}"`);
  }
  await chmod(binary, 0o755);
  return { name, version, path: binary };
}

async function findFile(dir: string, name: string, depth: number): Promise<string | undefined> {
  const entries = await readdir(dir, { withFileTypes: true });
  const direct = entries.find((e) => e.isFile() && e.name === name);
  if (direct !== undefined) {
    return join(dir, direct.name);
  }
  if (depth === 0) {
    return undefined;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = await findFile(join(dir, entry.name), name, depth - 1);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}
