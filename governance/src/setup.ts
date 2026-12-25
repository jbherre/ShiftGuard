// The first configuration, and the check that nobody weakened it later. The rules are policies of
// the main branch: Azure DevOps applies them to everyone, also to who skips this hub.
import {
  CONFIG_BRANCH,
  CONFIG_FILE,
  governanceConfigSchema,
  type GovernanceConfig,
} from '@shiftguard/core/governance';
import { AdoError, sameId, type Backend, type Person, type Policy } from './ports.js';
import { readConfig } from './registry.js';

const REVIEWERS = 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd';
const REQUIRED = 'fd2167ab-b0be-447a-8ec8-39368250530e';
const MERGE = 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab';

export const CHECKS = ['reviewers', 'security', 'risk', 'squash'] as const;
export type Check = (typeof CHECKS)[number];

const PATHS = {
  security: ['/requests/*', '/revocations/*', CONFIG_FILE],
  risk: ['/requests/two-approvals/*', CONFIG_FILE],
} as const;

export function expectedPolicies(
  config: GovernanceConfig,
  repositoryId: string,
): Record<Check, Policy> {
  const make = (type: string, settings: Record<string, unknown>): Policy => ({
    ...{ type, isEnabled: true, isBlocking: true },
    settings: {
      ...settings,
      scope: [{ repositoryId, refName: CONFIG_BRANCH, matchKind: 'Exact' }],
    },
  });
  const team = (stage: 'security' | 'risk') =>
    make(REQUIRED, {
      requiredReviewerIds: [config.approvers[stage].id],
      minimumApproverCount: 1,
      creatorVoteCounts: false,
      filenamePatterns: PATHS[stage],
      message: `ShiftGuard: ${config.approvers[stage].name}`,
    });
  return {
    reviewers: make(REVIEWERS, {
      minimumApproverCount: 1,
      creatorVoteCounts: false,
      allowDownvotes: false,
      blockLastPusherVote: true,
      resetOnSourcePush: true,
      // Also the votes that ask for changes: otherwise the answer to them would stay blocked.
      resetRejectionsOnSourcePush: true,
    }),
    security: team('security'),
    risk: team('risk'),
    squash: make(MERGE, {
      allowSquash: true,
      allowNoFastForward: false,
      allowRebase: false,
      allowRebaseMerge: false,
    }),
  };
}

function covers({ settings }: Policy, repositoryId: string): boolean {
  return settings.scope.some((s) => {
    // Whatever the default branch is today, it can be another one tomorrow.
    if (s.matchKind?.toLowerCase() === 'defaultbranch') return false;
    const repository =
      s.repositoryId === null ||
      s.repositoryId === undefined ||
      sameId(s.repositoryId, repositoryId);
    const ref = s.refName ?? '';
    const branch =
      ref === '' ||
      ref === CONFIG_BRANCH ||
      (s.matchKind?.toLowerCase() === 'prefix' && CONFIG_BRANCH.startsWith(ref));
    return repository && branch;
  });
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];

/** At least as strict as what the wizard creates, whoever created it. */
function enough(check: Check, { settings: s }: Policy, config: GovernanceConfig): boolean {
  switch (check) {
    case 'reviewers':
      return (
        Number(s['minimumApproverCount']) >= 1 &&
        s['creatorVoteCounts'] !== true &&
        s['allowDownvotes'] !== true &&
        s['blockLastPusherVote'] === true &&
        (s['resetOnSourcePush'] === true || s['resetRejectionsOnSourcePush'] === true)
      );
    case 'squash':
      return (
        s['allowSquash'] === true &&
        ['allowNoFastForward', 'allowRebase', 'allowRebaseMerge'].every((k) => s[k] !== true)
      );
    case 'security':
    case 'risk': {
      const ids = strings(s['requiredReviewerIds']);
      const patterns = strings(s['filenamePatterns']);
      return (
        // With more teams in the same policy, another one could be the one that approves.
        ids.length === 1 &&
        ids.every((id) => sameId(id, config.approvers[check].id)) &&
        s['creatorVoteCounts'] !== true &&
        // Otherwise an edit would not need the team.
        s['addedFilesOnly'] !== true &&
        // "!" takes paths away.
        !patterns.some((p) => p.startsWith('!')) &&
        (patterns.length === 0 || PATHS[check].every((p) => patterns.includes(p)))
      );
    }
  }
}

export type CheckResult = 'ok' | 'weak' | 'missing';

export function checkPolicies(
  policies: readonly Policy[],
  config: GovernanceConfig,
  repositoryId: string,
): Record<Check, CheckResult> {
  const result = (check: Check): CheckResult => {
    const { type } = expectedPolicies(config, repositoryId)[check];
    const near = policies.filter(
      (p) =>
        sameId(p.type, type) &&
        covers(p, repositoryId) &&
        (type !== REQUIRED ||
          strings(p.settings['requiredReviewerIds']).some(
            (id) =>
              (check === 'security' || check === 'risk') && sameId(id, config.approvers[check].id),
          )),
    );
    if (near.some((p) => p.isEnabled && p.isBlocking && enough(check, p, config))) return 'ok';
    return near.length > 0 ? 'weak' : 'missing';
  };
  return {
    reviewers: result('reviewers'),
    security: result('security'),
    risk: result('risk'),
    squash: result('squash'),
  };
}

export interface Health {
  policies: Record<Check, CheckResult>;
  /** In both teams: their vote only counts once, so they cannot be the two approvals. */
  overlap: string[];
  /** Teams without anyone to approve. */
  empty: ('security' | 'risk')[];
}

export async function health(backend: Backend, config: GovernanceConfig): Promise<Health> {
  const { security, risk } = config.approvers;
  const [repositoryId, policies, a, b] = await Promise.all([
    backend.repository(),
    backend.policies(),
    backend.members(security.id),
    backend.members(risk.id),
  ]);
  const shared = (p: Person) => b.some((q) => sameId(p.id, q.id));
  return {
    policies: checkPolicies(policies, config, repositoryId ?? ''),
    overlap: a.filter(shared).map((p) => p.name),
    empty: [
      ...(a.length === 0 ? (['security'] as const) : []),
      ...(b.length === 0 ? (['risk'] as const) : []),
    ],
  };
}

export const README = `# ShiftGuard configuration

Security exceptions of this project, managed with **ShiftGuard Governance**.

- \`shiftguard.json\`: who approves.
- \`requests/\`: approved exceptions, one file each. They are never edited or deleted.
- \`revocations/\`: exceptions that no longer count.

Everything gets here through a pull request. On every scan, ShiftGuard reads who approved each one
and ignores what does not have the approvals it needs.
`;

/** Creates the files, once. The teams of a configuration that exists change with a pull request. */
export async function initialize(backend: Backend, wanted: GovernanceConfig): Promise<void> {
  const config = governanceConfigSchema.parse(wanted);
  if ((await backend.repository()) === undefined) throw new AdoError(404, 'Reading the repository');
  const { setup, head, files } = await readConfig(backend);
  if (setup === 'not-configured') {
    const readme = files.some((f) => f.path.toLowerCase() === '/readme.md');
    await backend.push({
      ...{ branch: CONFIG_BRANCH, base: head, message: 'Configure ShiftGuard Governance' },
      changes: [
        { type: 'add', path: CONFIG_FILE, content: `${JSON.stringify(config, null, 2)}\n` },
        ...(readme ? [] : [{ type: 'add' as const, path: '/README.md', content: README }]),
      ],
    });
  }
  await createMissing(backend, config);
}

/** Only adds: a policy that exists, even a weak one, belongs to whoever created it. */
export async function createMissing(backend: Backend, config: GovernanceConfig): Promise<void> {
  const repositoryId = await backend.repository();
  if (repositoryId === undefined) throw new AdoError(404, 'Reading the repository');
  const now = checkPolicies(await backend.policies(), config, repositoryId);
  const wanted = expectedPolicies(config, repositoryId);
  for (const check of CHECKS) {
    if (now[check] !== 'ok') await backend.createPolicy(wanted[check]);
  }
}
