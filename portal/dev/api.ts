import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseRoles, type Role } from '@shiftguard/core/roles';
import { handleRequest, type AppDeps } from '../../services/api/src/app.js';
import type { Session } from '../../services/api/src/auth/session.js';
import { parseCookies, type Request } from '../../services/api/src/http.js';
import { SAMPLE_PEOPLE, sampleRequests, sampleStore } from '../../services/api/src/sample.js';

interface Account {
  /** The same as in the sample, for the requests this person made there to be theirs. */
  subject?: string;
  email: string;
  roles: readonly Role[];
}

/** Accounts the browser tests sign in with: ?as=none tests an account without a role. */
const ACCOUNTS: Record<string, Account> = {
  laura: SAMPLE_PEOPLE.developer,
  marco: SAMPLE_PEOPLE.security,
  ines: SAMPLE_PEOPLE.risk,
  // An administrator who also approves: sees decisions over sample data, and cannot take them.
  lead: { email: 'lead@example.test', roles: parseRoles(['Admin', 'SecurityApprover']) },
  ana: { email: 'ana@example.test', roles: parseRoles(['SecurityApprover']) },
  admin: { email: 'admin@example.test', roles: parseRoles(['Admin']) },
  none: { email: 'new@example.test', roles: [] },
};

const MAX_BODY = 100_000;

async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('The body is too large');
    chunks.push(chunk);
  }
  return size === 0 ? undefined : Buffer.concat(chunks).toString('utf8');
}

export function createDevApi(): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const now = () => new Date();
  const newData = () => ({ ...sampleStore(now()), ...sampleRequests(now()) });
  // Each browser test may have its own (x-store): what one approves does not reach the others.
  const stores = new Map<string, ReturnType<typeof newData>>();
  const sessions = new Map<string, Session>();
  let account = 'ana';

  return async (req, res) => {
    const origin = `http://${req.headers.host ?? 'localhost'}`;
    const url = new URL(req.url ?? '/', origin);
    const empty = req.headers['x-demo'] === 'empty';
    const name = String(req.headers['x-store'] ?? '');
    const data = stores.get(name) ?? newData();
    stores.set(name, data);
    const deps: AppDeps = {
      config: { origin, issuer: origin, loginUrl: origin, clientId: 'dev' },
      store: {
        getSession: (id) => Promise.resolve(sessions.get(id)),
        putSession: (s) => Promise.resolve(void sessions.set(s.id, s)),
        touchSession: () => Promise.resolve(),
        deleteSession: (id) => Promise.resolve(void sessions.delete(id)),
        setDataSource: (id, dataSource) => {
          const session = sessions.get(id);
          if (session !== undefined) sessions.set(id, { ...session, dataSource });
          return Promise.resolve();
        },
        ...data,
        ...(empty ? { listPipelines: () => Promise.resolve([]) } : {}),
      },
      login: (_attempt, code) => {
        const who = ACCOUNTS[code] ?? { email: 'nobody@example.test', roles: [] };
        return Promise.resolve({ subject: code, ...who, roles: [...who.roles] });
      },
      now,
      log: () => undefined,
    };
    const sent = await readBody(req);
    const request: Request = {
      method: req.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      headers: Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v]),
      ),
      cookies: parseCookies((req.headers.cookie ?? '').split(';')),
      ...(sent === undefined ? {} : { body: sent }),
    };
    const response = await handleRequest(deps, request);
    let { body } = response;
    const headers = { ...response.headers };
    // Cognito is not here: its login page answers at once, and its logout page is the cover.
    if (url.pathname === '/api/auth/login') {
      account = url.searchParams.get('as') ?? account;
      const state = new URL(headers['location'] ?? '', origin).searchParams.get('state') ?? '';
      headers['location'] = `/api/auth/callback?code=${account}&state=${encodeURIComponent(state)}`;
    }
    if (url.pathname === '/api/auth/logout' && response.status === 200) {
      body = JSON.stringify({ location: '/' });
    }
    res.writeHead(response.status, {
      ...headers,
      ...(response.cookies === undefined ? {} : { 'set-cookie': response.cookies }),
    });
    res.end(body);
  };
}
