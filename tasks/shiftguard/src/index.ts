import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, realpath, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import * as tl from 'azure-pipelines-task-lib/task.js';
import * as toolLib from 'azure-pipelines-tool-lib/tool.js';
import {
  REPORT_ATTACHMENT_TYPE,
  SARIF_ATTACHMENT_TYPE,
  compareSeverity,
  type ScanReport,
} from '@shiftguard/core';
import { SanitizingStream, scannerEnv } from './exec/sanitize.js';
import { detectApplicableTools } from './detect/inventory.js';
import { openRegistry } from './governance/azure-devops.js';
import { isCloneOf, organizationOf, registryLocation } from './governance/location.js';
import { readPublished } from './governance/published.js';
import { readTextFile } from './io/read-text.js';
import { renderConsoleSummary } from './report/console.js';
import { renderSummary } from './report/markdown.js';
import { reportSource } from './report/source.js';
import { LANGUAGES, type Language } from './report/texts.js';
import { AdoPullRequestApi } from './pr/ado-client.js';
import { baselineSource, loadBaseline } from './pr/baseline.js';
import { pullRequestContext, type PullRequestMode } from './pr/context.js';
import { decoratePullRequest } from './pr/decorate.js';
import { ConfigurationError, runShiftGuard, type ExceptionRegistry, type RunDeps } from './run.js';
import { installTool, type InstallerDeps } from './tools/installer.js';
import { REPOSITORY_LINK } from './tools/scanners.js';

const MAX_ISSUES = 20;

async function main(): Promise<void> {
  const sourceDir = requiredVariable('Build.SourcesDirectory');
  const tempDir = requiredVariable('Agent.TempDirectory');
  const toolsDir = tl.getVariable('Agent.ToolsDirectory') ?? tempDir;

  const workDir = join(tempDir, `shiftguard-${randomUUID()}`);
  await mkdir(workDir, { recursive: true, mode: 0o700 });
  const isolatedDir = join(workDir, 'isolated');
  await mkdir(isolatedDir, { mode: 0o700 });
  await symlink(sourceDir, join(isolatedDir, REPOSITORY_LINK), 'junction');

  const installerDeps: InstallerDeps = {
    findCached: (tool, version) => {
      const dir = toolLib.findLocalTool(tool, version);
      return dir === '' ? undefined : dir;
    },
    download: (url) => toolLib.downloadTool(url),
    cacheFile: (file, fileName, tool, version) => toolLib.cacheFile(file, fileName, tool, version),
    extract: async (archive, kind) => {
      if (kind === 'zip') return toolLib.extractZip(archive);
      if (kind === 'tar.gz') return toolLib.extractTar(archive);
      // A bare executable: copy the verified file to a private folder to run it from there.
      const dir = await mkdtemp(join(workDir, 'bin-'));
      await copyFile(archive, join(dir, basename(archive)));
      return dir;
    },
    log: (m) => {
      console.log(m);
    },
    warn: (m) => {
      tl.warning(m);
    },
  };

  const deps: RunDeps = {
    paths: {
      sourceDir,
      workDir,
      isolatedDir,
      cacheDir: join(toolsDir, 'shiftguard-cache'),
      // The bundle runs as dist/index.js; pinned rules are copied to dist/rules.
      assetsDir: join(dirname(process.argv[1] ?? '.'), 'rules'),
    },
    readText: readTextFile,
    install: (tool) => installTool(tool, installerDeps),
    exec: async (binary, args, cwd, timeoutMs) => {
      const out = new SanitizingStream((line) => {
        console.log(line);
      });
      const err = new SanitizingStream((line) => {
        console.log(line);
      });
      const runner = tl.tool(binary).arg(args);
      // An object, not a let: the timer callback mutates it while execAsync awaits.
      const budget = { exceeded: false };
      const timer = setTimeout(() => {
        budget.exceeded = true;
        runner.killChildProcess('SIGKILL');
      }, timeoutMs);
      try {
        const code = await runner.execAsync({
          cwd,
          env: scannerEnv(process.env),
          ignoreReturnCode: true,
          failOnStdErr: false,
          silent: false,
          outStream: out,
          errStream: err,
        });
        if (budget.exceeded) throw new ScannerTimeoutError(timeoutMs);
        return code;
      } catch (error) {
        throw budget.exceeded ? new ScannerTimeoutError(timeoutMs) : error;
      } finally {
        clearTimeout(timer);
      }
    },
    resolveInRepo: async (path) => {
      try {
        const root = await realpath(sourceDir);
        const target = await realpath(join(sourceDir, path));
        const rel = relative(root, target);
        return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? undefined : rel;
      } catch {
        return undefined;
      }
    },
    detectTools: (candidates, exclude) => detectApplicableTools(sourceDir, candidates, exclude),
    loadBaseline: async () => {
      const target = baselineSource((name) => tl.getVariable(name));
      if (target.kind === 'skip') return undefined;
      const auth = jobToken();
      if (!auth) return undefined;
      const baseline = await loadBaseline(target.source, auth);
      if (baseline === undefined) {
        console.log(`No ShiftGuard report found on ${target.source.targetBranch} to compare with`);
      }
      return baseline;
    },
    openRegistry: async (mode) => {
      if (mode === 'aws') return publishedRegistry(sourceDir);
      const auth = jobToken();
      if (!auth) throw new Error('the job access token is not available');
      return openRegistry(
        registryLocation((name) => tl.getVariable(name)),
        auth,
      );
    },
    isNamedRepository: async () =>
      isCloneOf(
        await readTextFile(join(sourceDir, '.git', 'config'), 256 * 1024),
        tl.getVariable('Build.Repository.Uri'),
      ),
    now: () => new Date(),
    log: (m) => {
      console.log(m);
    },
    warn: (m) => {
      tl.warning(m);
    },
    group: async (title, fn) => {
      console.log(`##[group]${title}`);
      try {
        return await fn();
      } finally {
        console.log('##[endgroup]');
      }
    },
  };

  const outcome = await runShiftGuard(
    {
      tools: tl.getInput('tools') ?? '',
      failOnSeverity: tl.getInput('failOnSeverity') ?? '',
      configFile: tl.getInput('configFile') ?? '',
      gateOn: tl.getInput('gateOn') ?? '',
      source: reportSource((name) => tl.getVariable(name)),
      governance: tl.getInput('governance') ?? '',
      ...identity(),
    },
    deps,
  );

  await publish(outcome.report, outcome.sarif, workDir);
  reportIssues(outcome.report);
  console.log(renderConsoleSummary(outcome.report));
  await decorate(outcome.report, outcome.errors);

  tl.setVariable('ShiftGuardGateStatus', outcome.report.gate.status, false, true);
  tl.setVariable('ShiftGuardBlocking', String(outcome.report.gate.blocking), false, true);
  // Lets a later step ship shiftguard-report.json elsewhere (e.g. S3, docs/AWS.md).
  tl.setVariable('ShiftGuardReportDir', workDir, false, true);

  if (outcome.errors.length > 0) {
    tl.setResult(
      tl.TaskResult.Failed,
      `ShiftGuard could not complete the scan (fail-closed): ${outcome.errors.join('; ')}`,
    );
    return;
  }
  switch (outcome.report.gate.status) {
    case 'failed':
      tl.setResult(
        tl.TaskResult.Failed,
        `${String(outcome.report.gate.blocking)} finding(s) at or above "${outcome.report.gate.threshold}"`,
      );
      return;
    case 'passed-with-issues':
      tl.setResult(tl.TaskResult.SucceededWithIssues, 'Findings below the blocking threshold');
      return;
    case 'passed':
      tl.setResult(tl.TaskResult.Succeeded, 'No findings');
      return;
  }
}

function identity(): { organization?: string; project?: string } {
  const organization = organizationOf(tl.getVariable('System.CollectionUri'));
  const project = tl.getVariable('System.TeamProject');
  return {
    ...(organization === undefined ? {} : { organization }),
    ...(project === undefined ? {} : { project }),
  };
}

/** The folder where an earlier step left what AWS publishes (docs/AWS.md). */
async function publishedRegistry(sourceDir: string): Promise<ExceptionRegistry> {
  const input = tl.getInput('exceptionsDirectory')?.trim() ?? '';
  if (!isAbsolute(input)) throw new Error('exceptionsDirectory must be a full path');
  const folder = await realpath(input);
  const rel = relative(await realpath(sourceDir), folder);
  // The repository would be approving its own exceptions.
  if (!(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))) {
    throw new Error('exceptionsDirectory must be outside the repository');
  }
  const files = {
    list: async () =>
      (await readdir(folder, { withFileTypes: true }))
        .filter((e) => e.isFile() && e.name.endsWith('.json'))
        .map((e) => e.name),
    read: (name: string, max: number) => readTextFile(join(folder, name), max),
  };
  return { exceptionsFor: (fingerprints) => readPublished(files, fingerprints) };
}

async function publish(report: ScanReport, sarif: object, workDir: string): Promise<void> {
  const reportPath = join(workDir, 'shiftguard-report.json');
  const sarifPath = join(workDir, 'shiftguard.sarif');
  const summaryPath = join(workDir, 'shiftguard-summary.md');

  await writeFile(reportPath, JSON.stringify(report), { mode: 0o600 });
  await writeFile(sarifPath, JSON.stringify(sarif, null, 2), { mode: 0o600 });
  await writeFile(summaryPath, renderSummary(report, language()), { mode: 0o600 });

  // Read by the "ShiftGuard" tab of the run.
  tl.addAttachment(REPORT_ATTACHMENT_TYPE, 'shiftguard-report.json', reportPath);
  tl.addAttachment(SARIF_ATTACHMENT_TYPE, 'shiftguard.sarif', sarifPath);
  // "ShiftGuard" section on the run summary page.
  tl.addAttachment('Distributedtask.Core.Summary', 'ShiftGuard', summaryPath);

  if (tl.getBoolInput('publishSarifArtifact', false)) {
    // Conventional artifact name read by SARIF viewers in Azure DevOps.
    tl.uploadArtifact('CodeAnalysisLogs', sarifPath, 'CodeAnalysisLogs');
  }
}

/** Of what people read. A wrong value is no reason to stop a scan. */
const language = (): Language => LANGUAGES.find((l) => l === tl.getInput('language')) ?? 'en';

const PR_MODES: readonly PullRequestMode[] = ['comment-and-status', 'status', 'off'];

/** Pull request comment and status. Best effort: a failure here never changes the gate. */
async function decorate(report: ScanReport, errors: string[]): Promise<void> {
  const input = tl.getInput('pullRequest') ?? '';
  const mode = PR_MODES.find((m) => m === input) ?? 'comment-and-status';
  const target = pullRequestContext(mode, (name) => tl.getVariable(name));
  if (target.kind === 'skip') {
    console.log(`Pull request decoration skipped: ${target.reason}`);
    return;
  }
  const auth = jobToken();
  if (!auth) {
    tl.warning('Pull request decoration skipped: the job access token is not available');
    return;
  }
  const api = new AdoPullRequestApi(target.context, auth);
  const problems = await decoratePullRequest(
    api,
    target.mode,
    target.context,
    report,
    errors,
    language(),
  );
  for (const p of problems) tl.warning(`Pull request decoration: ${p}`);
  if (problems.length === 0) {
    console.log(`Pull request ${String(target.context.pullRequestId)} decorated (${mode})`);
  }
}

/** Top blocking findings as pipeline issues, with file and line for quick navigation. */
function reportIssues(report: ScanReport): void {
  for (const warning of report.warnings.slice(0, MAX_ISSUES)) {
    tl.warning(warning);
  }
  const active = report.findings
    .filter((f) => f.suppression === undefined)
    .sort((a, b) => compareSeverity(a.severity, b.severity))
    .slice(0, MAX_ISSUES);
  const blocking = report.gate.threshold === 'none' ? 0 : report.gate.blocking;
  active.forEach((f, i) => {
    const type = i < blocking ? tl.IssueType.Error : tl.IssueType.Warning;
    const message = `[${f.severity.toUpperCase()}] ${f.ruleId}: ${f.title}`;
    tl.logIssue(type, message, f.file, f.startLine);
  });
}

/** The job's own short-lived token (System.AccessToken); never a PAT. */
function jobToken(): string | undefined {
  const token = tl.getEndpointAuthorizationParameter('SystemVssConnection', 'AccessToken', true);
  if (token === undefined || token === '') return undefined;
  tl.setSecret(token);
  return token;
}

function requiredVariable(name: string): string {
  const value = tl.getVariable(name);
  if (value === undefined || value === '') {
    throw new Error(`Pipeline variable ${name} is not set`);
  }
  return value;
}

main().catch((error: unknown) => {
  if (error instanceof ConfigurationError) {
    for (const e of error.errors) tl.error(e);
    tl.setResult(tl.TaskResult.Failed, 'Invalid ShiftGuard configuration');
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  tl.setResult(tl.TaskResult.Failed, `ShiftGuard failed: ${message}`);
});

class ScannerTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(
      `stopped after ${String(Math.round(timeoutMs / 60_000))} minute(s) (time budget exceeded)`,
    );
    this.name = 'ScannerTimeoutError';
  }
}
