import type { ExceptionEntry } from '../config/schema.js';
import type { Finding } from '../model/finding.js';
import { EXPIRING_SOON_DAYS, FALSE_POSITIVE_ONLY_TOOLS, MAX_EXCEPTION_DAYS } from './rules.js';

export type ExceptionStatus = 'active' | 'expiring-soon' | 'expired' | 'rejected' | 'unused';

export interface ExceptionEvaluation {
  /** Position in shiftguard.yml (0-based), to point the user at the right entry. */
  index: number;
  id?: string;
  status: ExceptionStatus;
  daysLeft: number;
  /** Fingerprints this exception suppressed. */
  suppressed: string[];
  /** Why a matching finding was NOT suppressed. */
  problems: string[];
}

export interface ApplyResult {
  findings: Finding[];
  evaluations: ExceptionEvaluation[];
}

/**
 * Applies exceptions to findings. An exception suppresses a finding only if it matches,
 * has not expired and respects the maximum duration for the finding's severity.
 * Suppressed findings are kept (with `suppression`) so they stay visible in every report.
 * `now` is injected to keep this function pure and testable.
 */
export function applyExceptions(
  findings: readonly Finding[],
  exceptions: readonly ExceptionEntry[],
  now: Date,
): ApplyResult {
  const today = utcDay(now);
  const result = findings.map((f) => ({ ...f }));

  const evaluations = exceptions.map((exception, index): ExceptionEvaluation => {
    const daysLeft = Math.round(
      (utcDay(new Date(`${exception.expires}T00:00:00Z`)) - today) / 86_400_000,
    );
    const matches = result.filter((f) => matchesScope(exception, f));
    const problems: string[] = [];
    const suppressed: string[] = [];
    const label = exception.id ?? `exceptions[${String(index)}]`;

    if (daysLeft < 0) {
      if (matches.length > 0) {
        problems.push(
          `${label} expired on ${exception.expires}; ${String(matches.length)} finding(s) are blocking again`,
        );
      }
      return {
        index,
        ...(exception.id === undefined ? {} : { id: exception.id }),
        status: 'expired',
        daysLeft,
        suppressed,
        problems,
      };
    }

    for (const finding of matches) {
      if (finding.suppression !== undefined) {
        continue; // already covered by an earlier exception
      }
      if (FALSE_POSITIVE_ONLY_TOOLS.includes(finding.tool) && exception.type !== 'false-positive') {
        problems.push(
          `${label}: ${finding.tool} findings can only be excepted as false-positive (rotate real secrets)`,
        );
        continue;
      }
      const maxDays = MAX_EXCEPTION_DAYS[exception.type][finding.severity];
      if (daysLeft > maxDays) {
        problems.push(
          `${label}: a ${exception.type} exception for a ${finding.severity} finding may last at most ${String(maxDays)} days (expires in ${String(daysLeft)})`,
        );
        continue;
      }
      finding.suppression = {
        type: exception.type,
        reason: exception.reason,
        approvedBy: exception.approvedBy,
        expires: exception.expires,
        ...(exception.id === undefined ? {} : { exceptionId: exception.id }),
        ...(exception.ticket === undefined ? {} : { ticket: exception.ticket }),
      };
      suppressed.push(finding.fingerprint);
    }

    let status: ExceptionStatus;
    if (suppressed.length > 0) {
      status = daysLeft <= EXPIRING_SOON_DAYS ? 'expiring-soon' : 'active';
    } else {
      status = problems.length > 0 ? 'rejected' : 'unused';
    }
    return {
      index,
      ...(exception.id === undefined ? {} : { id: exception.id }),
      status,
      daysLeft,
      suppressed,
      problems,
    };
  });

  return { findings: result, evaluations };
}

function matchesScope(exception: ExceptionEntry, finding: Finding): boolean {
  const scope = exception.scope;
  if ('fingerprint' in scope) {
    return finding.fingerprint === scope.fingerprint;
  }
  if (finding.ruleId !== scope.rule) {
    return false;
  }
  if ('path' in scope) {
    return finding.file === scope.path.replace(/^\.\//, '');
  }
  const pkg = finding.package;
  if (pkg === undefined) {
    return false;
  }
  return (
    scope.package === pkg.name || scope.package === `${pkg.name}@${pkg.installedVersion ?? ''}`
  );
}

function utcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}
