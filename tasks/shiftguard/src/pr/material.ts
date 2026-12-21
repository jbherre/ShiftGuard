/**
 * Changes in a pull request that deserve a security reviewer's eye even when no scanner finds
 * anything: they can weaken the controls themselves or change what ships.
 */
export type MaterialKind =
  | 'security-policy'
  | 'pipeline'
  | 'scanner-config'
  | 'dependencies'
  | 'infrastructure'
  | 'access-control';

export interface MaterialChange {
  kind: MaterialKind;
  /** review: can weaken security controls; info: changes what is built or deployed. */
  level: 'review' | 'info';
  paths: string[];
}

const RULES: {
  kind: MaterialKind;
  level: 'review' | 'info';
  test: (p: string, name: string) => boolean;
}[] = [
  {
    kind: 'security-policy',
    level: 'review',
    test: (p, name) =>
      name === 'shiftguard.yml' || name === 'shiftguard.yaml' || p.startsWith('.shiftguard/'),
  },
  {
    kind: 'pipeline',
    level: 'review',
    test: (p, name) =>
      /^azure-pipelines.*\.ya?ml$/.test(name) ||
      /(^|\/)(\.azure-pipelines|\.azuredevops|pipelines?|\.pipelines)\/.*\.ya?ml$/.test(p) ||
      p.startsWith('.github/workflows/'),
  },
  {
    kind: 'scanner-config',
    level: 'review',
    test: (_p, name) =>
      [
        '.semgrepignore',
        '.gitleaksignore',
        '.gitleaks.toml',
        '.trivyignore',
        '.trivyignore.yaml',
        'trivy.yaml',
        '.checkov.yml',
        '.checkov.yaml',
      ].includes(name),
  },
  {
    kind: 'access-control',
    level: 'review',
    test: (p, name) => name === 'CODEOWNERS' || p === '.github/dependabot.yml',
  },
  {
    kind: 'dependencies',
    level: 'info',
    test: (_p, name) =>
      [
        'package.json',
        'package-lock.json',
        'yarn.lock',
        'pnpm-lock.yaml',
        'requirements.txt',
        'poetry.lock',
        'Pipfile.lock',
        'pyproject.toml',
        'go.mod',
        'go.sum',
        'pom.xml',
        'build.gradle',
        'build.gradle.kts',
        'packages.lock.json',
        'Directory.Packages.props',
        'Cargo.lock',
        'Gemfile.lock',
        'composer.lock',
      ].includes(name) ||
      /^requirements.*\.txt$/.test(name) ||
      name.endsWith('.csproj'),
  },
  {
    kind: 'infrastructure',
    level: 'info',
    test: (_p, name) =>
      name.endsWith('.tf') ||
      name.endsWith('.bicep') ||
      name === 'Dockerfile' ||
      name.endsWith('.dockerfile') ||
      /^docker-compose.*\.ya?ml$/.test(name),
  },
];

const MAX_PATHS_PER_KIND = 20;

/** Groups the changed files by kind; each file counts once, under its first matching kind. */
export function classifyChanges(
  paths: readonly string[],
  configFile: string | null,
): MaterialChange[] {
  const byKind = new Map<MaterialKind, MaterialChange>();
  const policyFile = configFile?.replace(/^\/+/, '');
  for (const raw of paths) {
    const p = raw.replace(/^\/+/, '');
    const name = p.split('/').pop() ?? p;
    const rule = p === policyFile ? RULES[0] : RULES.find((r) => r.test(p, name));
    if (rule === undefined) continue;
    const entry = byKind.get(rule.kind) ?? { kind: rule.kind, level: rule.level, paths: [] };
    if (entry.paths.length < MAX_PATHS_PER_KIND) entry.paths.push(p);
    byKind.set(rule.kind, entry);
  }
  return RULES.map((r) => byKind.get(r.kind)).filter((c): c is MaterialChange => c !== undefined);
}
