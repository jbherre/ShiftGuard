import type { ReportSource } from '@shiftguard/core';

const PROVIDERS: Partial<Record<string, NonNullable<ReportSource['provider']>>> = {
  TfsGit: 'azure-repos',
  GitHub: 'github',
};
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

/**
 * Names of what was scanned, from predefined pipeline variables. Never the repository URL: it
 * can carry credentials. Lengths match the report schema, so a long name cannot invalidate it.
 */
export function reportSource(variable: (name: string) => string | undefined): ReportSource {
  const value = (name: string, max: number): string | undefined => {
    const v = variable(name)?.trim();
    return v === undefined || v === '' ? undefined : v.slice(0, max);
  };
  const repository = value('Build.Repository.Name', 250);
  const provider = PROVIDERS[variable('Build.Repository.Provider') ?? ''];
  const branch = value('Build.SourceBranch', 250);
  const pipeline = value('Build.DefinitionName', 260);
  const commit = variable('Build.SourceVersion')?.toLowerCase();
  return {
    ...(repository === undefined ? {} : { repository }),
    ...(provider === undefined ? {} : { provider }),
    ...(branch === undefined ? {} : { branch }),
    ...(commit !== undefined && COMMIT.test(commit) ? { commit } : {}),
    ...(pipeline === undefined ? {} : { pipeline }),
  };
}
