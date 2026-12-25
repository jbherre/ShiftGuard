// What the address may carry. Anything else is dropped, so a link cannot break a page.
import { z } from 'zod';
import { SEVERITIES } from '@shiftguard/core/report-schema';
import { NO_FILTERS, REQUEST_PHASES, REQUEST_VIEWS, type Filters } from '@shiftguard/design';

const text = (max: number) => z.coerce.string().max(max).optional().catch(undefined);

export const rootSearch = z.object({
  /** Finding open in the side panel: <pipeline>~<fingerprint>. */
  finding: text(400),
  login: z.literal('failed').optional().catch(undefined),
});

export const filterSearch = z.object({
  q: text(200),
  /** Comma separated, so the address stays readable. */
  severity: text(60),
  tool: text(50),
  repository: text(600),
  status: z.enum(['active', 'suppressed', 'fixed', 'all']).optional().catch(undefined),
  group: z.enum(['fix', 'none']).optional().catch(undefined),
});
export type FilterSearch = z.infer<typeof filterSearch>;

/** The page of one repository or one pipeline: its id, and the filters of its findings. */
export const oneSearch = filterSearch.omit({ repository: true }).extend({
  id: text(600).transform((id) => id ?? ''),
});

export const requestsSearch = z.object({
  view: z.enum(REQUEST_VIEWS).optional().catch(undefined),
  state: z.enum(REQUEST_PHASES).optional().catch(undefined),
});

export const requestSearch = z.object({ id: text(20).transform((id) => id ?? '') });

/** The finding a request is about, or the request that is answered. */
export const askSearch = z.object({ pipeline: text(300), fingerprint: text(32), id: text(20) });

export function toFilters(s: FilterSearch): Filters {
  const wanted = (s.severity ?? '').split(',');
  return {
    q: s.q ?? '',
    severity: SEVERITIES.filter((x) => wanted.includes(x)),
    tool: s.tool ?? '',
    repository: s.repository ?? '',
    status: s.status ?? NO_FILTERS.status,
    group: s.group ?? NO_FILTERS.group,
  };
}

/** Only what differs from the default goes in the address. */
export function toSearch(f: Filters): FilterSearch {
  const some = (v: string) => (v === '' ? undefined : v);
  return {
    q: some(f.q),
    severity: some(f.severity.join(',')),
    tool: some(f.tool),
    repository: some(f.repository),
    status: f.status === NO_FILTERS.status || f.status === 'new' ? undefined : f.status,
    group: f.group === NO_FILTERS.group ? undefined : f.group,
  };
}
