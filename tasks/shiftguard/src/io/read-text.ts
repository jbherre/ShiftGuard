import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export class FileTooLargeError extends Error {
  constructor(path: string, maxBytes: number) {
    super(`${path} exceeds ${String(maxBytes)} bytes`);
    this.name = 'FileTooLargeError';
  }
}

/**
 * Reads a UTF-8 file that may be attacker-influenced (policy file, scanner output).
 *
 * The file is opened once and every check runs on that same descriptor, so it cannot be
 * swapped between the check and the read (TOCTOU). Symbolic links are refused, and the
 * size limit is enforced on the bytes actually read, not only on the reported size.
 * Returns undefined when the path does not exist or is not a regular file.
 */
export async function readTextFile(path: string, maxBytes: number): Promise<string | undefined> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ELOOP' || code === 'EISDIR') return undefined;
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return undefined;
    if (info.size > maxBytes) throw new FileTooLargeError(path, maxBytes);

    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
      if (length > maxBytes) throw new FileTooLargeError(path, maxBytes);
    }
    return buffer.subarray(0, length).toString('utf8');
  } finally {
    await handle.close();
  }
}
