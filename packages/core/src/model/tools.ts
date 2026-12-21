import { Minimatch } from 'minimatch';
import type { ToolName } from './finding.js';

export const TOOL_CATEGORIES = [
  'dependencies',
  'iac',
  'secrets',
  'code',
  'containers',
  'kubernetes',
  'sbom',
] as const;
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

/** Files worth opening to decide, from their first bytes, whether a tool applies. */
export interface ContentHint {
  files: readonly string[];
  /** Any match on the file head is enough. Simple, linear patterns only (no ReDoS). */
  patterns: readonly RegExp[];
}

export interface ToolInfo {
  category: ToolCategory;
  /** What the tool looks at, for logs and the tab. */
  title: string;
  /** In auto mode, the tool runs when any repository file matches. */
  appliesTo: 'always' | { paths: readonly string[]; content?: ContentHint };
}

/** Manifests and lock files Trivy reads (dependency scanning). */
const DEPENDENCY_FILES = [
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'requirements*.txt',
  'Pipfile.lock',
  'poetry.lock',
  'uv.lock',
  'go.mod',
  'Cargo.lock',
  'pom.xml',
  'gradle.lockfile',
  '*.gradle',
  '*.gradle.kts',
  'packages.lock.json',
  'packages.config',
  '*.csproj',
  '*.deps.json',
  'composer.lock',
  'Gemfile.lock',
  'mix.lock',
  'pubspec.lock',
  'Package.resolved',
  'Podfile.lock',
  'conan.lock',
];

/**
 * The scanner catalog: what each tool covers and when it is worth running.
 * Adding a scanner = an entry here, its pinned release in tools.lock.json and its
 * command adapter in the task.
 */
export const TOOL_INFO: Readonly<Record<ToolName, ToolInfo>> = {
  trivy: {
    category: 'dependencies',
    title: 'Vulnerable dependencies',
    appliesTo: { paths: DEPENDENCY_FILES.map((f) => `**/${f}`) },
  },
  checkov: {
    category: 'iac',
    title: 'Infrastructure as code',
    appliesTo: {
      paths: [
        '**/*.tf',
        '**/*.tf.json',
        '**/*.bicep',
        '**/Dockerfile',
        '**/Dockerfile.*',
        '**/*.dockerfile',
        '**/Chart.yaml',
      ],
      content: {
        files: ['**/*.yaml', '**/*.yml', '**/*.json', '**/*.template'],
        patterns: [
          // Kubernetes manifest
          /^apiVersion:[ \t]*\S/m,
          /"apiVersion"[ \t]*:[ \t]*"[^"]+"[\s\S]{0,400}"kind"/,
          // CloudFormation
          /AWSTemplateFormatVersion/,
          /\bAWS::[A-Za-z0-9]+::[A-Za-z0-9]+/,
          // ARM template
          /schema\.management\.azure\.com\/schemas\/[\w./-]*deploymentTemplate/i,
        ],
      },
    },
  },
  gitleaks: {
    category: 'secrets',
    title: 'Hard-coded secrets',
    // Secrets can be in any file type.
    appliesTo: 'always',
  },
  opengrep: {
    category: 'code',
    title: 'Insecure code and pipeline patterns',
    appliesTo: {
      paths: [
        '**/*.py',
        '**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}',
        '**/*.java',
        '**/*.cs',
        '**/*.go',
        '**/*.{sh,ps1}',
      ],
      content: {
        // Azure Pipelines YAML (any file name).
        files: ['**/*.yml', '**/*.yaml'],
        patterns: [
          /^[ \t-]*(?:script|bash|pwsh|powershell|task|checkout|template):[ \t]/m,
          /\$\(\s*System\.AccessToken\s*\)/,
        ],
      },
    },
  },
};

/** Bytes of a file read to apply content hints. */
export const CONTENT_HINT_BYTES = 8 * 1024;

export interface SkippedTool {
  tool: ToolName;
  reason: string;
}

export interface ToolSelection {
  selected: ToolName[];
  skipped: SkippedTool[];
  /** The first file that made each tool applicable, or "always". */
  evidence: Partial<Record<ToolName, string>>;
}

const GLOB = { dot: true, nocase: true } as const;

interface CompiledTool {
  tool: ToolName;
  paths: Minimatch[];
  contentFiles: Minimatch[];
  patterns: readonly RegExp[];
}

/**
 * Decides, file by file, which candidate tools apply to a repository (auto mode).
 * Files that match an exclude glob never count as evidence. Content is only read for
 * files that a still-undecided tool may care about, and each file at most once.
 */
export class ApplicabilityMatcher {
  private readonly pending: CompiledTool[] = [];
  private readonly evidence: Partial<Record<ToolName, string>> = {};
  private readonly exclude: Minimatch[];

  constructor(
    private readonly candidates: readonly ToolName[],
    exclude: readonly string[],
  ) {
    this.exclude = exclude.map((p) => new Minimatch(p, { dot: true }));
    for (const tool of candidates) {
      const applies = TOOL_INFO[tool].appliesTo;
      if (applies === 'always') {
        this.evidence[tool] = 'always';
        continue;
      }
      this.pending.push({
        tool,
        paths: applies.paths.map((p) => new Minimatch(p, GLOB)),
        contentFiles: (applies.content?.files ?? []).map((p) => new Minimatch(p, GLOB)),
        patterns: applies.content?.patterns ?? [],
      });
    }
  }

  /** True once every candidate is known to apply: the caller can stop walking. */
  get done(): boolean {
    return this.pending.length === 0;
  }

  /** `file` is repository-relative with forward slashes. */
  async consider(file: string, readHead: () => Promise<string | undefined>): Promise<void> {
    if (this.pending.length === 0 || this.exclude.some((m) => m.match(file))) {
      return;
    }
    let head: { text: string | undefined } | undefined;
    for (const entry of [...this.pending]) {
      let matched = entry.paths.some((m) => m.match(file));
      if (!matched && entry.contentFiles.some((m) => m.match(file))) {
        head ??= { text: await readHead() };
        const text = head.text;
        matched = text !== undefined && entry.patterns.some((p) => p.test(text));
      }
      if (matched) {
        this.evidence[entry.tool] = file;
        this.pending.splice(this.pending.indexOf(entry), 1);
      }
    }
  }

  result(): ToolSelection {
    const selected = this.candidates.filter((t) => this.evidence[t] !== undefined);
    const skipped = this.candidates
      .filter((t) => this.evidence[t] === undefined)
      .map((tool) => ({
        tool,
        reason: `no files for ${TOOL_INFO[tool].title.toLowerCase()} in the repository`,
      }));
    return { selected, skipped, evidence: { ...this.evidence } };
  }
}
