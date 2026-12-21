import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseRoles, type Role } from '@shiftguard/core/roles';
import { handleRequest, type AppDeps } from '../../services/api/src/app.js';
import type { Session } from '../../services/api/src/auth/session.js';
import { parseCookies, type Request } from '../../services/api/src/http.js';
import { sampleData } from './data.js';

/** Accounts the browser tests sign in with: ?as=none tests an account without a role. */
const ACCOUNTS: Record<string, { email: string; roles: Role[] }> = {
  ana: { email: 'ana@example.test', roles: parseRoles(['SecurityApprover']) },
  none: { email: 'new@example.test', roles: [] },
};

export function createDevApi(): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const now = () => new Date();
  const data = sampleData(now());
  const sessions = new Map<string, Session>();
  let account = 'ana';

  return async (req, res) => {
    const origin = `http://${req.headers.host ?? 'localhost'}`;
    const url = new URL(req.url ?? '/', origin);
    const empty = req.headers['x-demo'] === 'empty';
    const deps: AppDeps = {
      config: { origin, issuer: origin, loginUrl: origin, clientId: 'dev' },
      store: {
        getSession: (id) => Promise.resolve(sessions.get(id)),
        putSession: (s) => Promise.resolve(void sessions.set(s.id, s)),
        touchSession: () => Promise.resolve(),
        deleteSession: (id) => Promise.resolve(void sessions.delete(id)),
        listPipelines: () => Promise.resolve(empty ? [] : data.pipelines),
        listScans: (p, limit) =>
          Promise.resolve(data.scans.filter((s) => s.pipeline === p).slice(0, limit)),
        listFindings: (p) => Promise.resolve(data.findings.filter((f) => f.pipeline === p)),
        getFinding: (p, id) =>
          Promise.resolve(data.findings.find((f) => f.pipeline === p && f.fingerprint === id)),
      },
      login: (_attempt, code) => {
        const who = ACCOUNTS[code] ?? { email: 'nobody@example.test', roles: [] };
        return Promise.resolve({ subject: code, ...who });
      },
      now,
      log: () => undefined,
    };
    const request: Request = {
      method: req.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      headers: Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v]),
      ),
      cookies: parseCookies((req.headers.cookie ?? '').split(';')),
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
