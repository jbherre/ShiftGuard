// The public demo: the queries and the rules of the API over the sample, inside the page. It has
// no server, no accounts and no way to reach real data. What is done lasts until it is reloaded.
import { can, type Role } from '@shiftguard/core/roles';
import { HttpError } from '../../services/api/src/errors.js';
import { READS } from '../../services/api/src/reads.js';
import { REQUEST_ROUTES } from '../../services/api/src/request-routes.js';
import { SAMPLE_PEOPLE, sampleRequests, sampleStore } from '../../services/api/src/sample.js';

const now = () => new Date();
const store = { ...sampleStore(now()), ...sampleRequests(now()) };
const people = Object.values(SAMPLE_PEOPLE);
let actor = SAMPLE_PEOPLE.security;

/** The visitor looks at the demo as the person with this role. */
export function become(role: Role): void {
  actor = people.find((p) => p.roles.includes(role)) ?? actor;
}

interface Answer {
  status: number;
  body: unknown;
}
const refuse = (status: number, error: string): Answer => ({ status, body: { error } });

export async function answer(
  path: string,
  { method = 'GET', body }: { method?: string; body?: string } = {},
): Promise<Answer> {
  const { pathname, searchParams: query } = new URL(path, 'https://demo.invalid');
  const route = `${method} ${pathname}`;
  if (route === 'GET /api/auth/me') {
    const { email, roles } = actor;
    return { status: 200, body: { email, roles, csrf: '', expiresAt: 0, data: 'sample' } };
  }
  const read = method === 'GET' && Object.hasOwn(READS, pathname) ? READS[pathname] : undefined;
  const request = Object.hasOwn(REQUEST_ROUTES, route) ? REQUEST_ROUTES[route] : undefined;
  const permission = read === undefined ? request?.permission : 'posture:read';
  if (permission === undefined) return refuse(404, 'not-found');
  if (!can(actor.roles, permission)) return refuse(403, 'forbidden');
  try {
    if (read !== undefined) return { status: 200, body: await read({ store, now }, query) };
    const call = {
      query,
      body: body === undefined ? undefined : (JSON.parse(body) as unknown),
      actor,
    };
    return { status: 200, body: await request?.run({ store, now }, call) };
  } catch (error) {
    if (error instanceof HttpError) return refuse(error.status, error.code);
    throw error;
  }
}
