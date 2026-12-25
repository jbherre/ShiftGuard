import { expect, it } from 'vitest';
import { eventsOf } from '../src/events.js';
import type { Person, PullNote } from '../src/ports.js';
import type { RequestRecord } from '../src/registry.js';
import { NOW, World, ines, laura, marco, record } from './world.js';

const AT = NOW.getTime() + 60 * 60_000;
const at = (minute: number) => new Date(AT + minute * 60_000).toISOString();
const vote = (minute: number, by: Person, value: number): PullNote => ({
  ...{ kind: 'vote', at: at(minute), by, vote: value },
});
/** With these people among the ones who voted: Azure DevOps keeps that list, not the threads. */
const voted = (r: RequestRecord, ...who: Person[]): RequestRecord => ({
  ...r,
  pull: { ...r.pull, votes: who.map((p) => ({ ...p, vote: 0, votedFor: [] })) },
});
const TEAMS = { security: [marco.id], risk: [ines.id] };

it('only tells the votes of who may decide, with the comment that came with each', async () => {
  const w = await World.start();
  const id = await w.ask('critical');
  const r = record(await w.as(laura), id);
  const said = (minute: number, text: string): PullNote => ({
    ...{ kind: 'comment', at: at(minute), by: marco, text },
  });
  const events = eventsOf(
    voted(r, laura, marco),
    [
      vote(0, laura, 10),
      vote(1, { id: 'x', name: 'Someone' }, 10),
      said(2, 'An old question'),
      vote(20, marco, 10),
      vote(21, marco, 10),
      vote(22, marco, 0),
      said(23, 'Not like this'),
      vote(23, marco, -10),
    ],
    TEAMS,
    { by: laura, at: at(30), comment: 'Fixed' },
  );
  expect(events.map((e) => [e.action, e.to, e.comment])).toEqual([
    ['submit', 'pending-security', undefined],
    ['approve', 'pending-risk', undefined],
    // Voting no without abandoning leaves it open: it is not a rejection yet.
    ['reject', 'changes-requested', 'Not like this'],
    ['revoke', 'revoked', 'Fixed'],
  ]);
});

it('tells who has both roles', async () => {
  const w = await World.start();
  const id = await w.ask('critical');
  const r = record(await w.as(laura), id);
  const [, first] = eventsOf(voted(r, marco), [vote(1, marco, 5)], {
    ...{ security: [marco.id], risk: [marco.id] },
  });
  expect(first?.roles).toEqual(['SecurityApprover', 'RiskOwner']);
  // A thread that says so is not a vote.
  expect(eventsOf(r, [vote(1, marco, 5)], TEAMS)).toHaveLength(1);
});
