// The portal API: routing, session, authorization and CSRF. Pure over its ports, so every rule is
// unit-tested without AWS; handler.ts wires DynamoDB, SSM and the function URL event.
import { can, type Permission } from '@shiftguard/core/roles';
import {
  LoginError,
  authorizeUrl,
  decodeAttempt,
  encodeAttempt,
  logoutUrl,
  newAttempt,
  type Identity,
  type LoginAttempt,
} from './auth/oidc.js';
import {
  SESSION_SECONDS,
  TOUCH_SECONDS,
  dataSourceOf,
  isLive,
  newSession,
  sessionId,
  type DataSource,
  type Session,
} from './auth/session.js';
import type { PortalConfig } from './config.js';
import { HttpError } from './errors.js';
import {
  json,
  readJson,
  redirect,
  sameText,
  setCookie,
  type Request,
  type Response,
} from './http.js';
import { connectedPipelines } from './queries.js';
import { READS, type DataStore } from './reads.js';
import { REQUEST_ROUTES } from './request-routes.js';
import type { RequestStore } from './requests.js';
import { sampleRequests, sampleStore } from './sample.js';

export interface Store extends DataStore, RequestStore {
  getSession: (id: string) => Promise<Session | undefined>;
  putSession: (session: Session) => Promise<void>;
  /** Must not recreate a session deleted meanwhile (logout in another tab). */
  touchSession: (id: string, lastUsed: number) => Promise<void>;
  setDataSource: (id: string, source: DataSource) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
}

export interface AppDeps {
  config: PortalConfig;
  store: Store;
  login: (attempt: LoginAttempt, code: string) => Promise<Identity>;
  now: () => Date;
  log: (message: string, fields?: Record<string, unknown>) => void;
}

const SESSION_COOKIE = 'sg_session';
const LOGIN_COOKIE = 'sg_login';
const LOGIN_SECONDS = 600;

type Handler = (deps: AppDeps, request: Request, session: Session) => Promise<Response>;

interface Route {
  permission: Permission;
  /** Never answers with sample data. */
  real?: boolean;
  handle: Handler;
}

/** Every signed-in route and the permission it needs. A route without one cannot be declared. */
const ROUTES: Record<string, Route> = {
  ...Object.fromEntries(
    Object.entries(READS).map(([path, read]): [string, Route] => [
      `GET ${path}`,
      {
        permission: 'posture:read',
        handle: async (deps, { query }) => json(200, await read(deps, query)),
      },
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(REQUEST_ROUTES).map(([name, { permission, run }]): [string, Route] => [
      name,
      { permission, handle: (deps, request, session) => answer(run, deps, request, session) },
    ]),
  ),
  'GET /api/admin': { permission: 'portal:manage', real: true, handle: getAdmin },
  'POST /api/admin/data': { permission: 'portal:manage', real: true, handle: setData },
};

async function answer(
  run: (typeof REQUEST_ROUTES)[string]['run'],
  deps: AppDeps,
  request: Request,
  session: Session,
): Promise<Response> {
  const write = request.method !== 'GET';
  // The sample lives for one request: saying yes would lose what the person wrote.
  if (write && dataSourceOf(session) === 'sample') {
    throw new HttpError(409, 'sample-data');
  }
  const body = write ? readJson(request) : undefined;
  const { subject, email, roles } = session;
  const actor = { subject, email, roles };
  const result = await run(deps, { query: request.query, body, actor });
  if (write) deps.log('request changed', { subject, path: request.path, result });
  return json(200, result);
}

export async function handleRequest(deps: AppDeps, request: Request): Promise<Response> {
  try {
    return await route(deps, request);
  } catch (error) {
    if (error instanceof HttpError) return json(error.status, { error: error.code });
    // Details stay in the log: messages can name tables or internal hosts.
    deps.log('request failed', {
      path: request.path,
      error: error instanceof Error ? `${error.name}: ${error.message}` : 'unknown',
    });
    return json(500, { error: 'internal' });
  }
}

async function route(deps: AppDeps, request: Request): Promise<Response> {
  const name = `${request.method} ${request.path}`;
  if (name === 'GET /api/auth/login') return startLogin(deps, request);
  if (name === 'GET /api/auth/callback') return finishLogin(deps, request);

  const session = await currentSession(deps, request);
  if (request.method !== 'GET') checkCsrf(deps, request, session);
  if (name === 'GET /api/auth/me') {
    const { email, roles, csrf, expiresAt } = session;
    return json(200, { email, roles, csrf, expiresAt, data: dataSourceOf(session) });
  }
  if (name === 'POST /api/auth/logout') {
    await deps.store.deleteSession(session.id);
    return json(200, { location: logoutUrl(deps.config) }, [clear(SESSION_COOKIE, 'Strict')]);
  }

  const match = Object.hasOwn(ROUTES, name) ? ROUTES[name] : undefined;
  if (match === undefined) throw new HttpError(404, 'not-found');
  if (!can(session.roles, match.permission)) {
    deps.log('access denied', { subject: session.subject, route: name });
    throw new HttpError(403, 'forbidden');
  }
  if (match.real === true || dataSourceOf(session) === 'real') {
    return match.handle(deps, request, session);
  }
  const now = deps.now();
  const store = { ...deps.store, ...sampleStore(now), ...sampleRequests(now) };
  return match.handle({ ...deps, store }, request, session);
}

const clear = (name: string, sameSite: 'Strict' | 'Lax') => setCookie(name, '', sameSite, 0);

function startLogin(deps: AppDeps, request: Request): Response {
  const attempt = newAttempt(request.query.get('returnTo'));
  // Lax: this cookie must come back on the redirect from the login pages, another site.
  return redirect(authorizeUrl(deps.config, attempt), [
    setCookie(LOGIN_COOKIE, encodeAttempt(attempt), 'Lax', LOGIN_SECONDS),
  ]);
}

async function finishLogin(deps: AppDeps, request: Request): Promise<Response> {
  const attempt = decodeAttempt(request.cookies.get(`__Host-${LOGIN_COOKIE}`));
  const state = request.query.get('state') ?? '';
  const code = request.query.get('code') ?? '';
  const done = clear(LOGIN_COOKIE, 'Lax');
  const failed = (reason: string) => {
    deps.log('login failed', { reason });
    return redirect('/?login=failed', [done]);
  };
  if (attempt === undefined || !sameText(attempt.state, state)) return failed('state mismatch');
  if (code === '' || code.length > 2000) return failed('no authorization code');
  let who: Identity;
  try {
    who = await deps.login(attempt, code);
  } catch (error) {
    return failed(error instanceof LoginError ? error.message : 'login service unavailable');
  }
  // Always a new session id: one planted before login is useless (session fixation).
  const { token, session } = newSession(who, seconds(deps));
  await deps.store.putSession(session);
  deps.log('login', { subject: who.subject, roles: who.roles });
  return redirect(attempt.returnTo, [
    setCookie(SESSION_COOKIE, token, 'Strict', SESSION_SECONDS),
    done,
  ]);
}

const seconds = (deps: AppDeps) => Math.floor(deps.now().getTime() / 1000);

async function currentSession(deps: AppDeps, request: Request): Promise<Session> {
  const token = request.cookies.get(`__Host-${SESSION_COOKIE}`);
  if (token?.length !== 43) throw new HttpError(401, 'signed-out');
  const session = await deps.store.getSession(sessionId(token));
  const now = seconds(deps);
  if (session === undefined || !isLive(session, now)) throw new HttpError(401, 'signed-out');
  if (now - session.lastUsed >= TOUCH_SECONDS) await deps.store.touchSession(session.id, now);
  return session;
}

/** On top of SameSite=Strict: a token only this origin can read, and the browser's Origin. */
function checkCsrf(deps: AppDeps, request: Request, session: Session): void {
  if (
    request.headers['origin'] !== deps.config.origin ||
    !sameText(request.headers['x-csrf-token'] ?? '', session.csrf)
  ) {
    throw new HttpError(403, 'csrf');
  }
}

async function getAdmin({ store }: AppDeps, _request: Request, session: Session) {
  const pipelines = connectedPipelines(await store.listPipelines());
  return json(200, { data: dataSourceOf(session), pipelines });
}

/** Only for this session: nobody else sees the sample, and signing out goes back to real data. */
async function setData({ store, log }: AppDeps, request: Request, session: Session) {
  const source = request.query.get('source');
  if (source !== 'real' && source !== 'sample') throw new HttpError(400, 'invalid-query');
  await store.setDataSource(session.id, source);
  log('data source changed', { subject: session.subject, source });
  return json(200, { data: source });
}
