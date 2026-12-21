import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Finding } from '../src/index.js';

export function fixture(name: string): unknown {
  const path = fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixture names are test constants
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/** Overrides may set optional fields to `undefined` to remove them. */
export type FindingOverrides = { [K in keyof Finding]?: Finding[K] | undefined };

export function makeFinding(overrides: FindingOverrides = {}): Finding {
  const merged: Record<string, unknown> = {
    fingerprint: '0123456789abcdef0123456789abcdef',
    tool: 'checkov',
    ruleId: 'CKV_AWS_20',
    title: 'S3 bucket is public',
    message: 'S3 bucket is public',
    severity: 'high',
    severitySource: 'builtin-map',
    file: 'terraform/s3.tf',
    startLine: 10,
    ...overrides,
  };
  return Object.fromEntries(
    Object.entries(merged).filter(([, value]) => value !== undefined),
  ) as unknown as Finding;
}

/** Minimal valid SARIF log with one run. */
export function sarif(run: Record<string, unknown>): unknown {
  return { version: '2.1.0', runs: [run] };
}
