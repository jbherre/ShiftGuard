import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RequestDraft } from '@shiftguard/core/requests';
import { parseReport, type Report } from '../../ui/src/shared/report.js';
import { createRequest, decideRequest } from '../src/actions.js';
import { memoryBackend, type Memory } from '../src/memory.js';
import type { Person } from '../src/ports.js';
import { load, type RequestRecord, type Snapshot } from '../src/registry.js';
import { CONFIG, PEOPLE, TEAMS, sampleRun } from '../src/sample.js';
import { initialize } from '../src/setup.js';

export const report: Report = parseReport(
  readFileSync(join(import.meta.dirname, '../../ui/public/sample-report.json'), 'utf8'),
);
export const NOW = new Date('2026-12-24T12:00:00Z');
export const { laura, marco, ines } = PEOPLE;
export const draft: RequestDraft = {
  type: 'remediation-pending',
  reason: 'The fix arrives with the next release.',
  owner: 'Store Team',
  ticket: 'https://dev.azure.com/contoso/Store/_workitems/edit/7',
  expires: '2027-01-02',
};

export class World {
  private clock = NOW.getTime();
  readonly backend: Memory = memoryBackend({
    me: laura,
    teams: TEAMS,
    now: () => new Date((this.clock += 1000 * 60)),
    runs: { runs: [sampleRun(report, 1, 'store-api', { mode: 'azure-devops' })], errors: [] },
  });

  static async start(): Promise<World> {
    const world = new World();
    await initialize(world.backend, CONFIG);
    return world;
  }
  async as(person: Person, now = NOW): Promise<Snapshot> {
    this.backend.become(person);
    return load(this.backend, new Map(), now);
  }
  /** A finding by severity, which decides how many approvals it needs. */
  async finding(severity: string, nth = 0) {
    const found = (await this.as(laura)).findings.filter(
      (f) => f.target.severity === severity && f.active && f.target.tool !== 'gitleaks',
    )[nth];
    if (found === undefined) throw new Error(`No ${severity}`);
    return found;
  }
  async ask(severity: string, nth = 0): Promise<string> {
    const finding = await this.finding(severity, nth);
    return createRequest(this.backend, await this.as(laura), finding, draft, NOW);
  }
  async decide(
    person: Person,
    id: string,
    action: Parameters<typeof decideRequest>[3],
    comment = 'Reviewed with the team.',
  ) {
    const snapshot = await this.as(person);
    await decideRequest(this.backend, snapshot, record(snapshot, id), action, comment, NOW);
  }
}

export function record(snapshot: Snapshot, id: string): RequestRecord {
  const found = snapshot.records.find((r) => r.file.id === id);
  if (found === undefined) throw new Error(`No ${id}`);
  return found;
}
