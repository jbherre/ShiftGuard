import { isAbsolute, relative, resolve } from 'node:path';
import {
  DEFAULT_FAIL_ON,
  GATE_SCOPES,
  applyExceptions,
  compareSeverity,
  compareWithBaseline,
  evaluateGate,
  filterExcluded,
  normalizeSarif,
  parseConfig,
  REPORT_SCHEMA_VERSION,
  resolvePolicy,
  toSarif,
  type Baseline,
  type Comparison,
  type ExceptionEntry,
  type FailThreshold,
  type Finding,
  type GateScope,
  type ReportSource,
  type ScanReport,
  type ShiftGuardConfig,
  type ToolName,
  type ToolRun,
} from '@shiftguard/core';
import {
  GOVERNANCE_MODES,
  repositoryKey,
  verifyRegistered,
  type GovernanceConfig,
  type RegisteredException,
} from '@shiftguard/core/governance';
import type { DetectResult } from './detect/inventory.js';
import type { InstalledTool } from './tools/installer.js';
import { buildCommands, type ScanPaths } from './tools/scanners.js';

export const DEFAULT_CONFIG_FILE = 'shiftguard.yml';
const MAX_SARIF_BYTES = 200 * 1024 * 1024;

export interface RunInputs {
  tools: string;
  failOnSeverity: string;
  /** Empty means the default file, which is optional. */
  configFile: string;
  /** all (default) or new: on pull requests, block only findings the PR introduces. */
  gateOn?: string;
  source?: ReportSource;
  /** The registry of approved exceptions: none (default), azure-devops or aws. */
  governance?: string;
  organization?: string;
  project?: string;
}

/** Everything that touches the outside world, injected so the orchestration is testable. */
export interface RunDeps {
  paths: ScanPaths;
  readText(path: string, maxBytes: number): Promise<string | undefined>;
  install(tool: ToolName): Promise<InstalledTool>;
  /** Rejects when the scanner runs past timeoutMs (it is stopped first). */
  exec(binary: string, args: string[], cwd: string, timeoutMs: number): Promise<number>;
  /**
   * Resolves a repository-relative path on disk (symlinks included) and returns it only if
   * it exists and stays inside the repository.
   */
  resolveInRepo(path: string): Promise<string | undefined>;
  /** Auto mode: which candidates have files to scan. */
  detectTools(candidates: readonly ToolName[], exclude: readonly string[]): Promise<DetectResult>;
  /** Pull request builds: the target branch's latest report, when there is one. */
  loadBaseline?(): Promise<Baseline | undefined>;
  /** Fails when the registry cannot be read: without it nobody knows what was accepted. */
  openRegistry?(mode: 'azure-devops' | 'aws'): Promise<ExceptionRegistry>;
  /** Whether the code here is the one of the repository that the pipeline variables name. */
  isNamedRepository?(): Promise<boolean>;
  now(): Date;
  log(message: string): void;
  warn(message: string): void;
  group<T>(title: string, fn: () => Promise<T>): Promise<T>;
}

export interface ExceptionRegistry {
  config?: GovernanceConfig;
  exceptionsFor(
    fingerprints: ReadonlySet<string>,
    repository: string,
  ): Promise<{ registered: RegisteredException[]; problems: string[] }>;
}

export interface RunOutcome {
  report: ScanReport;
  sarif: object;
  /** Fatal problems: configuration errors or scanners that could not run (fail closed). */
  errors: string[];
}

export class ConfigurationError extends Error {
  constructor(readonly errors: string[]) {
    super(errors.join('\n'));
    this.name = 'ConfigurationError';
  }
}

export async function runShiftGuard(inputs: RunInputs, deps: RunDeps): Promise<RunOutcome> {
  const loaded = await loadConfig(inputs.configFile, deps);
  const { configFile } = loaded;
  const errors: string[] = [];
  const warnings: string[] = [];
  const wanted = (inputs.governance ?? '').trim() || 'none';
  const governance = GOVERNANCE_MODES.find((g) => g === wanted);
  if (governance === undefined && wanted !== 'none' && wanted !== 'file') {
    throw new ConfigurationError([
      `governance must be one of: none, ${GOVERNANCE_MODES.join(', ')}`,
    ]);
  }
  if (wanted === 'file') {
    warnings.push(
      'governance: file no longer exists, because the people of a repository could approve their own exceptions. Use azure-devops or aws',
    );
  }
  const registry = governance === undefined ? undefined : await openRegistry(governance, deps);
  const config = onlyStricter(
    loaded.config,
    registry?.config,
    configFile ?? DEFAULT_CONFIG_FILE,
    warnings,
  );

  const resolved = resolvePolicy(
    { tools: inputs.tools, failOnSeverity: inputs.failOnSeverity },
    config,
  );
  if (!resolved.ok) {
    throw new ConfigurationError(resolved.errors);
  }
  const policy = resolved.policy;
  const floor = registry?.config?.failOnSeverity;
  if (floor !== undefined && isLaxer(policy.failOnSeverity, floor)) {
    deps.warn(`failOnSeverity is ${floor}, the least this project allows (shiftguard-config)`);
    policy.failOnSeverity = floor;
  }
  const gateOn = (inputs.gateOn ?? '').trim() || 'all';
  const scope = GATE_SCOPES.find((g) => g === gateOn);
  if (scope === undefined) {
    throw new ConfigurationError([`gateOn must be one of: ${GATE_SCOPES.join(', ')}`]);
  }
  const opengrepRules: string[] = [];
  for (const rule of policy.opengrepRules) {
    const inside = await deps.resolveInRepo(rule);
    if (inside === undefined) {
      throw new ConfigurationError([
        `opengrep.rules: "${rule}" does not exist or points outside the repository`,
      ]);
    }
    opengrepRules.push(inside);
  }
  deps.log(
    `Policy: tools=${policy.toolSelection === 'auto' ? `auto [${policy.tools.join(',')}]` : policy.tools.join(',')} (${policy.sources.tools}), failOnSeverity=${policy.failOnSeverity} (${policy.sources.failOnSeverity})`,
  );
  if (policy.failOnSeverity === 'none') {
    deps.warn('Report-only mode (failOnSeverity: none): findings will not fail the build');
  }

  const toolRuns: ToolRun[] = [];
  let findings: Finding[] = [];

  let toRun: readonly ToolName[] = policy.tools;
  if (policy.toolSelection === 'auto') {
    const detected = await deps.detectTools(policy.tools, policy.exclude);
    if (detected.warning !== undefined) {
      deps.warn(detected.warning);
      warnings.push(detected.warning);
    }
    toRun = detected.selected;
    for (const tool of detected.selected) {
      const evidence = detected.evidence[tool];
      if (evidence !== undefined) deps.log(`auto: ${tool} runs (${evidence})`);
    }
    for (const { tool, reason } of detected.skipped) {
      deps.log(`auto: ${tool} skipped (${reason})`);
      toolRuns.push({ name: tool, status: 'skipped', durationMs: 0, findings: 0, reason });
    }
  }

  for (const tool of toRun) {
    const started = Date.now();
    await deps.group(`ShiftGuard · ${tool}`, async () => {
      let version: string | undefined;
      try {
        const installed = await deps.install(tool);
        version = installed.version;
        const own: Finding[] = [];
        for (const command of buildCommands(tool, deps.paths, {
          opengrepRules,
        })) {
          const exitCode = await deps.exec(
            installed.path,
            command.args,
            command.isolated?.cwd ?? deps.paths.sourceDir,
            command.timeoutMinutes * 60_000,
          );
          if (!command.okExitCodes.includes(exitCode)) {
            throw new Error(`${tool} exited with code ${String(exitCode)}`);
          }
          const text = await deps.readText(command.sarifPath, MAX_SARIF_BYTES);
          if (text === undefined) {
            throw new Error(`${tool} did not produce a SARIF report`);
          }
          const normalized = normalizeSarif(JSON.parse(text) as unknown, {
            severityOverrides: policy.severityOverrides,
            root: command.isolated?.root,
          });
          own.push(...normalized.findings);
          warnings.push(...normalized.warnings);
        }
        const unique = mostSevere(own);
        findings = findings.concat(unique);
        toolRuns.push({
          name: tool,
          version,
          status: 'succeeded',
          durationMs: Date.now() - started,
          findings: unique.length,
        });
        deps.log(`${tool} ${version}: ${String(unique.length)} finding(s)`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${tool}: ${message}`);
        toolRuns.push({
          name: tool,
          ...(version === undefined ? {} : { version }),
          status: 'failed',
          durationMs: Date.now() - started,
          findings: 0,
          error: message,
        });
      }
    });
  }

  const { kept, excluded } = filterExcluded(findings, policy.exclude);
  let exceptions: ExceptionEntry[] = [];
  if (registry !== undefined) {
    const approved = await approvedExceptions(registry, kept, inputs, deps);
    exceptions = approved.entries;
    warnings.push(...approved.problems);
    deps.log(`Exceptions approved in the registry: ${String(exceptions.length)}`);
  }
  const applied = applyExceptions(kept, exceptions, deps.now());
  for (const evaluation of applied.evaluations) {
    warnings.push(...evaluation.problems);
  }
  let scanned = applied.findings;
  let comparison: Comparison | undefined;
  const baseline = deps.loadBaseline === undefined ? undefined : await loadBaselineSafely(deps);
  if (baseline !== undefined) {
    ({ findings: scanned, comparison } = compareWithBaseline(
      applied.findings,
      baseline,
      policy.failOnSeverity,
    ));
    deps.log(
      `Compared with ${baseline.branch} (build ${String(baseline.buildId)}): ${String(comparison.new)} new, ${String(comparison.fixed)} fixed`,
    );
  }
  // Without a baseline nothing is marked as pre-existing, so "new" blocks everything (fail safe).
  const effectiveScope: GateScope = baseline === undefined ? 'all' : scope;
  if (scope === 'new' && baseline === undefined) {
    const note = 'gateOn: new has no baseline report to compare with; every finding can block';
    deps.warn(note);
    warnings.push(note);
  }
  const gate = evaluateGate(scanned, policy.failOnSeverity, effectiveScope);
  const status = errors.length > 0 ? 'failed' : gate.status;

  const report: ScanReport = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    generatedAt: deps.now().toISOString(),
    ...(inputs.source === undefined ? {} : { source: inputs.source }),
    gate: {
      status,
      threshold: policy.failOnSeverity,
      blocking: gate.summary.blocking,
      scope: effectiveScope,
    },
    ...(comparison === undefined ? {} : { comparison }),
    policy: {
      tools: policy.tools,
      toolSelection: policy.toolSelection,
      failOnSeverity: policy.failOnSeverity,
      exclude: policy.exclude,
      sources: policy.sources,
      configFile,
      ...(governance === undefined ? {} : { governance }),
    },
    summary: { ...gate.summary, excluded },
    tools: toolRuns,
    findings: scanned,
    exceptions: applied.evaluations,
    warnings,
  };

  const sarif = toSarif(
    applied.findings,
    toolRuns
      .filter((t) => t.status !== 'skipped')
      .map((t) => ({ name: t.name, version: t.version })),
  );
  return { report, sarif, errors };
}

/** Once each, as severe as the strictest rule that found it says. */
function mostSevere(findings: readonly Finding[]): Finding[] {
  const found = new Map<string, Finding>();
  for (const f of findings) {
    const known = found.get(f.fingerprint);
    if (known === undefined || compareSeverity(f.severity, known.severity) < 0) {
      found.set(f.fingerprint, f);
    }
  }
  return [...found.values()];
}

/** A baseline is an optimization for review, never a reason to fail the scan. */
async function loadBaselineSafely(deps: RunDeps): Promise<Baseline | undefined> {
  try {
    return await deps.loadBaseline?.();
  } catch (error) {
    deps.warn(
      `Baseline comparison skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}

async function openRegistry(
  mode: 'azure-devops' | 'aws',
  deps: RunDeps,
): Promise<ExceptionRegistry> {
  if (deps.openRegistry === undefined) throw new Error('No registry of exceptions');
  try {
    return await deps.openRegistry(mode);
  } catch (error) {
    // It may also say how strict the gate is, so guessing is not an option.
    const message = error instanceof Error ? error.message : String(error);
    throw new ConfigurationError([`governance ${mode}: the registry cannot be read: ${message}`]);
  }
}

/** Whatever cannot be proven does not suppress anything, and says why. */
async function approvedExceptions(
  registry: ExceptionRegistry,
  findings: readonly Finding[],
  { source, organization, project }: RunInputs,
  deps: RunDeps,
) {
  const repository = source?.repository;
  if (repository === undefined || organization === undefined || project === undefined) {
    return { entries: [], problems: ['Exceptions are not applied: the repository is unknown'] };
  }
  try {
    // A pipeline that another repository starts gets the name of that one in its variables.
    if ((await deps.isNamedRepository?.()) !== true) {
      throw new Error(
        `the sources folder is not a checkout of ${repository} (the pipeline checks out several repositories, or another one started it)`,
      );
    }
    const key = repositoryKey({ organization, project, repository, provider: source?.provider });
    const { registered, problems } = await registry.exceptionsFor(
      new Set(findings.map((f) => f.fingerprint)),
      key,
    );
    const verified = verifyRegistered(registered, findings, key, deps.now());
    return { entries: verified.entries, problems: [...problems, ...verified.problems] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { entries: [], problems: [`Exceptions are not applied: ${message}`] };
  }
}

const STRICTNESS: Record<FailThreshold, number> = { none: 0, critical: 1, high: 2, medium: 3 };
const isLaxer = (a: FailThreshold, b: FailThreshold) => STRICTNESS[a] < STRICTNESS[b];

/**
 * The file of the repository can only make the gate stricter: whatever silences a finding there
 * would be an exception that nobody else approved.
 */
function onlyStricter(
  config: ShiftGuardConfig | undefined,
  project: GovernanceConfig | undefined,
  file: string,
  warnings: string[],
): ShiftGuardConfig | undefined {
  const exclude = project?.exclude;
  if (config === undefined) return exclude && { version: 1, exclude };
  const { exceptions, exclude: own, tools, failOnSeverity, ...rest } = config;
  const least = project?.failOnSeverity ?? DEFAULT_FAIL_ON;
  const laxer = failOnSeverity !== undefined && isLaxer(failOnSeverity, least);
  const ignored = [
    ...((exceptions?.length ?? 0) > 0 ? ['exceptions'] : []),
    ...((own?.length ?? 0) > 0 ? ['exclude'] : []),
    ...(Array.isArray(tools) ? ['tools'] : []),
    ...(laxer ? ['failOnSeverity'] : []),
  ];
  if (ignored.length > 0) {
    warnings.push(
      `${file}: ${ignored.join(', ')} not applied. This file can only make the gate stricter: exceptions are approved in a central registry`,
    );
  }
  return {
    ...rest,
    ...(exclude === undefined ? {} : { exclude }),
    ...(failOnSeverity === undefined || laxer ? {} : { failOnSeverity }),
  };
}

async function loadConfig(
  configInput: string,
  deps: RunDeps,
): Promise<{ config: ShiftGuardConfig | undefined; configFile: string | null }> {
  const explicit = configInput.trim() !== '';
  const requested = explicit ? configInput.trim() : DEFAULT_CONFIG_FILE;
  const fullPath = resolve(deps.paths.sourceDir, requested);
  const rel = relative(deps.paths.sourceDir, fullPath);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new ConfigurationError([
      `configFile must point to a file inside the repository: "${requested}"`,
    ]);
  }

  const text = await deps.readText(fullPath, 512 * 1024);
  if (text === undefined) {
    if (explicit) {
      throw new ConfigurationError([`Configuration file not found: ${rel}`]);
    }
    deps.log(`No ${DEFAULT_CONFIG_FILE} found; using task inputs and defaults`);
    return { config: undefined, configFile: null };
  }

  const parsed = parseConfig(text);
  if (!parsed.ok) {
    throw new ConfigurationError(parsed.errors.map((e) => `${rel}: ${e}`));
  }
  deps.log(`Loaded policy from ${rel}`);
  return { config: parsed.config, configFile: rel.split('\\').join('/') };
}
