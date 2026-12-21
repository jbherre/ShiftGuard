import { Writable } from 'node:stream';

/**
 * Neutralizes Azure Pipelines logging commands (`##vso[...]`, `##[...]`) in third-party output.
 * A scanner may print attacker-controlled text from the repository (file names, snippets);
 * if it contained `##vso[task.setvariable ...]` the agent would execute it.
 */
export function neutralizeLoggingCommands(text: string): string {
  return text.replace(/##(vso)?\[/gi, (match) => match.replace('##', '#​#'));
}

/** Line-buffered writable that sanitizes and forwards to a sink. */
export class SanitizingStream extends Writable {
  private pending = '';

  constructor(private readonly sink: (line: string) => void) {
    super();
  }

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    done: (error?: Error | null) => void,
  ): void {
    this.pending += chunk.toString();
    const lines = this.pending.split('\n');
    this.pending = lines.pop() ?? '';
    for (const line of lines) {
      this.sink(neutralizeLoggingCommands(line));
    }
    done();
  }

  override _final(done: (error?: Error | null) => void): void {
    if (this.pending !== '') {
      this.sink(neutralizeLoggingCommands(this.pending));
      this.pending = '';
    }
    done();
  }
}

const ALLOWED_ENV = new Set([
  'PATH',
  'HOME',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'LC_ALL',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
]);
const ALLOWED_PREFIXES = ['TRIVY_', 'CKV_'];

/**
 * Minimal environment for scanners: what they need to run (also behind a proxy) and their
 * own configuration variables, but not the pipeline's variables or secrets.
 */
export function scannerEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (ALLOWED_ENV.has(key) || ALLOWED_PREFIXES.some((p) => key.startsWith(p))) {
      env[key] = value;
    }
  }
  return env;
}
