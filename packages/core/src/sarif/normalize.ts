import { createHash } from 'node:crypto';
import type { Finding, PackageInfo, SeveritySource } from '../model/finding.js';
import { builtinSeverity } from '../severity/builtin-map.js';
import {
  compareSeverity,
  isSeverity,
  severityFromSarifLevel,
  severityFromScore,
  type Severity,
} from '../severity/severity.js';
import { normalizeArtifactPath } from './paths.js';
import { sarifLogSchema, type SarifResult, type SarifRule, type SarifRun } from './schema.js';

export class SarifValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SarifValidationError';
  }
}

export interface NormalizeOptions {
  /** ruleId → severity, from shiftguard.yml. Highest priority. */
  severityOverrides?: Readonly<Record<string, Severity>> | undefined;
  /** An override can only make a finding more severe. */
  raiseOnly?: boolean | undefined;
  /** Folder through which the scanner saw the repository; not part of the path of a file. */
  root?: string | undefined;
}

export interface NormalizeResult {
  findings: Finding[];
  warnings: string[];
}

const LIMITS = { title: 300, message: 4000, description: 2000, id: 200 } as const;

const VULN_ID = /^(?:CVE-\d{4}-\d{1,10}|GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})$/i;

/** Snippets that secret scanners leave after redaction. */
const REDACTED_SNIPPET = /^(?:REDACTED|\*+)$/i;

/** Trivy message fields. Literal, anchored, linear-time patterns (no ReDoS). */
const MESSAGE_FIELDS = {
  package: /^Package:[ \t]*(\S[^\n]{0,199})$/m,
  installed: /^Installed Version:[ \t]*(\S[^\n]{0,199})$/m,
  fixed: /^Fixed Version:[ \t]*(\S[^\n]{0,199})$/m,
} as const;

/** Parses an untrusted SARIF log and returns tool-agnostic findings. */
export function normalizeSarif(input: unknown, options: NormalizeOptions = {}): NormalizeResult {
  const parsed = sarifLogSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue ? issue.path.join('.') || '(root)' : '(root)';
    throw new SarifValidationError(`Invalid SARIF at ${where}: ${issue?.message ?? 'unknown'}`);
  }

  const findings: Finding[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  for (const run of parsed.data.runs) {
    for (const finding of normalizeRun(run, options, warnings)) {
      if (seen.has(finding.fingerprint)) {
        continue; // same issue reported twice (e.g. duplicated dependency paths)
      }
      seen.add(finding.fingerprint);
      findings.push(finding);
    }
  }
  return { findings, warnings };
}

function normalizeRun(run: SarifRun, options: NormalizeOptions, warnings: string[]): Finding[] {
  const tool = truncate(run.tool.driver.name.trim().toLowerCase(), 50);
  const toolVersion = run.tool.driver.version ?? run.tool.driver.semanticVersion;
  const rules = run.tool.driver.rules ?? [];
  const rulesById = new Map(rules.map((r) => [r.id, r]));

  return (run.results ?? []).map((result) => {
    const rule =
      (result.ruleIndex === undefined ? undefined : rules[result.ruleIndex]) ??
      (result.ruleId === undefined ? undefined : rulesById.get(result.ruleId));
    const ruleId = truncate(result.ruleId ?? rule?.id ?? 'unknown-rule', LIMITS.id);

    const physical = result.locations?.[0]?.physicalLocation;
    const rawUri = physical?.artifactLocation?.uri;
    const file = withoutRoot(
      normalizeArtifactPath(rawUri, physical?.artifactLocation?.uriBaseId, run.originalUriBaseIds),
      options.root,
    );
    if (rawUri !== undefined && file === undefined) {
      warnings.push(
        `${tool}/${ruleId}: ignored unsafe or non-file location "${truncate(rawUri, 120)}"`,
      );
    }

    const messageText = truncate(
      result.message.text ?? result.message.markdown ?? '',
      LIMITS.message,
    );
    const pkg = extractPackage(result, messageText);
    const score = extractScore(rule, result);
    const { severity, source } = resolveSeverity({
      tool,
      ruleId,
      rule,
      result,
      score,
      overrides: options.severityOverrides,
      raiseOnly: options.raiseOnly === true,
    });

    const startLine = physical?.region?.startLine;
    const endLine = physical?.region?.endLine;
    const anchor = fingerprintAnchor(result, pkg, physical?.region?.snippet?.text, startLine);
    const title = truncate(
      usefulTitle(rule?.shortDescription?.text) ??
        firstSentence(rule?.fullDescription?.text) ??
        firstLine(messageText) ??
        ruleId,
      LIMITS.title,
    );
    const description = rule?.fullDescription?.text;
    const helpUri = safeHttpsUrl(rule?.helpUri);
    const cwe = cweIds(rule?.properties?.['tags'] ?? result.properties?.['tags']);

    const finding: Finding = {
      fingerprint: fingerprint([tool, ruleId, file ?? '', anchor]),
      tool,
      ruleId,
      title,
      message: messageText,
      severity,
      severitySource: source,
      ...(toolVersion === undefined ? {} : { toolVersion }),
      ...(description === undefined
        ? {}
        : { description: truncate(description, LIMITS.description) }),
      ...(score === undefined ? {} : { score }),
      ...(file === undefined ? {} : { file }),
      ...(startLine === undefined ? {} : { startLine }),
      ...(endLine === undefined ? {} : { endLine }),
      ...(helpUri === undefined ? {} : { helpUri }),
      ...(VULN_ID.test(ruleId) ? { cve: ruleId } : {}),
      ...(cwe.length === 0 ? {} : { cwe }),
      ...(pkg === undefined ? {} : { package: pkg }),
    };
    return finding;
  });
}

interface SeverityInput {
  tool: string;
  ruleId: string;
  rule: SarifRule | undefined;
  result: SarifResult;
  score: number | undefined;
  overrides: Readonly<Record<string, Severity>> | undefined;
  raiseOnly: boolean;
}

const withoutRoot = (file: string | undefined, root: string | undefined) =>
  root !== undefined && file?.startsWith(`${root}/`) === true ? file.slice(root.length + 1) : file;

/**
 * Priority: explicit override (shiftguard.yml) → the tool's own label (e.g. Trivy "HIGH" tag)
 * → numeric score (CVSS bands) → ShiftGuard built-in map → SARIF level.
 */
function resolveSeverity(input: SeverityInput): { severity: Severity; source: SeveritySource } {
  const override = input.overrides?.[input.ruleId];
  if (override === undefined) return ownSeverity(input);
  const own = input.raiseOnly ? ownSeverity(input) : undefined;
  return own === undefined || compareSeverity(override, own.severity) < 0
    ? { severity: override, source: 'override' }
    : own;
}

function ownSeverity(input: SeverityInput): { severity: Severity; source: SeveritySource } {
  const tagged = severityFromTags(
    input.rule?.properties?.['tags'] ?? input.result.properties?.['tags'],
  );
  if (tagged !== undefined) {
    return { severity: tagged, source: 'tool-tag' };
  }

  const fromScore = input.score === undefined ? undefined : severityFromScore(input.score);
  if (fromScore !== undefined) {
    return { severity: fromScore, source: 'score' };
  }

  const builtin = builtinSeverity(input.tool, input.ruleId);
  if (builtin !== undefined) {
    return { severity: builtin, source: 'builtin-map' };
  }

  const level = input.result.level ?? input.rule?.defaultConfiguration?.level;
  return { severity: severityFromSarifLevel(level), source: 'level' };
}

const CWE_TAG = /^CWE-(\d{1,5})\b/i;
const MAX_CWES = 5;

/** "CWE-89: SQL Injection" -> "CWE-89"; deduplicated and capped. */
function cweIds(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const ids = new Set<string>();
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const match = CWE_TAG.exec(tag.trim());
    if (match?.[1] !== undefined) ids.add(`CWE-${String(Number(match[1]))}`);
    if (ids.size === MAX_CWES) break;
  }
  return [...ids];
}

function severityFromTags(tags: unknown): Severity | undefined {
  if (!Array.isArray(tags)) {
    return undefined;
  }
  for (const tag of tags) {
    if (typeof tag === 'string' && /^[A-Z]+$/.test(tag)) {
      const lower = tag.toLowerCase();
      if (isSeverity(lower)) {
        return lower;
      }
    }
  }
  return undefined;
}

function extractScore(rule: SarifRule | undefined, result: SarifResult): number | undefined {
  const raw = result.properties?.['security-severity'] ?? rule?.properties?.['security-severity'];
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  return Number.isFinite(value) && value >= 0 && value <= 10 ? value : undefined;
}

/** Package coordinates from Trivy-style messages ("Package: x", "Installed Version: y"). */
function extractPackage(result: SarifResult, message: string): PackageInfo | undefined {
  const field = (pattern: RegExp): string | undefined => pattern.exec(message)?.[1]?.trim();
  let name = field(MESSAGE_FIELDS.package);
  let installedVersion = field(MESSAGE_FIELDS.installed);
  const fixedVersion = field(MESSAGE_FIELDS.fixed);

  if (name === undefined) {
    // Fallback: location message "path: name@version" (scoped npm names start with @)
    const locationText = result.locations?.[0]?.message?.text;
    const match = locationText === undefined ? null : /: (@?[^@\s]+)@(\S+)$/.exec(locationText);
    if (match?.[1] !== undefined) {
      name = match[1];
      installedVersion ??= match[2];
    }
  }
  if (name === undefined) {
    return undefined;
  }
  return {
    name,
    ...(installedVersion === undefined ? {} : { installedVersion }),
    ...(fixedVersion === undefined || fixedVersion === '' ? {} : { fixedVersion }),
  };
}

/**
 * What makes a finding "the same" across runs, independent of line numbers:
 * the vulnerable package, a scanner-provided fingerprint, or the code snippet's first line.
 */
function fingerprintAnchor(
  result: SarifResult,
  pkg: PackageInfo | undefined,
  snippet: string | undefined,
  startLine: number | undefined,
): string {
  if (pkg !== undefined) {
    return `pkg:${pkg.name}@${pkg.installedVersion ?? ''}`;
  }
  const partial = result.partialFingerprints;
  if (partial !== undefined) {
    // Gitleaks (dir mode) sends keys with empty values; those would make every result alike.
    const first = Object.keys(partial)
      .sort()
      .find((key) => (partial[key] ?? '') !== '');
    if (first !== undefined) {
      return `fp:${first}=${partial[first] ?? ''}`;
    }
  }
  const snippetLine = snippet
    ?.split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '');
  // A redacted snippet ("REDACTED", "*****") says nothing about which secret it was.
  if (snippetLine !== undefined && !REDACTED_SNIPPET.test(snippetLine)) {
    return `snippet:${snippetLine.replace(/\s+/g, ' ')}`;
  }
  return startLine === undefined ? '' : `line:${String(startLine)}`;
}

/** Semgrep-family tools fill shortDescription with "<Tool> Finding: <rule id>". */
const GENERIC_TITLE = /^(?:Opengrep|Semgrep) Finding: /;

function usefulTitle(text: string | undefined): string | undefined {
  return text === undefined || GENERIC_TITLE.test(text) ? undefined : text;
}

function firstSentence(text: string | undefined): string | undefined {
  const trimmed = text?.trim();
  if (trimmed === undefined || trimmed === '') return undefined;
  const end = trimmed.search(/\.(?:\s|$)/);
  return end === -1 ? trimmed : trimmed.slice(0, end);
}

function fingerprint(parts: string[]): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 32);
}

function safeHttpsUrl(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function firstLine(text: string): string | undefined {
  const line = text.split('\n')[0]?.trim();
  return line === undefined || line === '' ? undefined : line;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
