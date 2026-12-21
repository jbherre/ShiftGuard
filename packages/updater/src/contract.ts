/**
 * Contract test: the packaged task, run with the new scanner versions against demo/, must
 * still produce the findings the demo plants on purpose. A scanner that changes its output
 * format, flags or rule ids breaks this before users see it.
 */

export interface ContractReport {
  tools: { name: string; status: string; findings: number; error?: string }[];
  findings: { tool: string; ruleId: string }[];
}

/** tool -> rule ids (or prefixes ending in "*") the demo must keep producing. */
export const DEMO_CONTRACT: Readonly<Record<string, readonly string[]>> = {
  trivy: ['CVE-*'],
  checkov: ['CKV_DOCKER_*', 'CKV_AWS_*'],
  gitleaks: ['generic-api-key'],
  opengrep: ['sg-py-sql-injection', 'sg-py-command-injection', 'sg-ado-persist-credentials'],
};

export function checkContract(
  report: ContractReport,
  contract: Readonly<Record<string, readonly string[]>> = DEMO_CONTRACT,
): string[] {
  const problems: string[] = [];
  for (const [tool, expected] of Object.entries(contract)) {
    const run = report.tools.find((t) => t.name === tool);
    if (run === undefined) {
      problems.push(`${tool}: did not run`);
      continue;
    }
    if (run.status !== 'succeeded') {
      problems.push(`${tool}: ${run.status}${run.error === undefined ? '' : ` (${run.error})`}`);
      continue;
    }
    const ids = report.findings.filter((f) => f.tool === tool).map((f) => f.ruleId);
    for (const pattern of expected) {
      const found = pattern.endsWith('*')
        ? ids.some((id) => id.startsWith(pattern.slice(0, -1)))
        : ids.includes(pattern);
      if (!found) problems.push(`${tool}: expected a "${pattern}" finding in the demo`);
    }
  }
  return problems;
}
