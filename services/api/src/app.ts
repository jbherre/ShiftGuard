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
  isLive,
  newSession,
  sessionId,
  type Session,
} from './auth/session.js';
import type { PortalConfig } from './config.js';
import {
  HttpError,
  json,
  redirect,
  sameText,
  setCookie,
  type Request,
  type Response,
} from './http.js';
import {
  findingDetail,
  findingsQuery,
  overview,
  pipelineDetail,
  selectFindings,
  type FindingRow,
  type PipelineRow,
  type ScanRow,
} from './queries.js';

export interface Store {
  getSession: (id: string) => Promise<Session | undefined>;
  putSession: (session: Session) => Promise<void>;
  /** Must not recreate a session deleted meanwhile (logout in another tab). */
  touchSession: (id: string, lastUsed: number) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  listPipelines: () => Promise<PipelineRow[]>;
  /** Newest first. */
  listScans: (pipeline: string, limit: number) => Promise<ScanRow[]>;
  listFindings: (pipeline: string) => Promise<FindingRow[]>;
  getFinding: (pipeline: string, fingerprint: string) => Promise<FindingRow | undefined>;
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
const SCANS_PER_PIPELINE = 100;

type Handler = (deps: AppDeps, request: Request, session: Session) => Promise<Response>;

/** Every signed-in route and the permission it needs. A route without one cannot be declared. */
const ROUTES: Record<string, { permission: Permission; handle: Handler }> = {
  'GET /api/overview': { permission: 'posture:read', handle: getOverview },
  'GET /api/pipelines': {
    permission: 'posture:read',
    handle: async ({ store }) => json(200, { items: await store.listPipelines() }),
  },
  'GET /api/pipeline': { permission: 'posture:read', handle: getPipeline },
  'GET /api/scans': { permission: 'posture:read', handle: getScans },
  'GET /api/findings': { permission: 'posture:read', handle: getFindings },
  'GET /api/finding': { permission: 'posture:read', handle: getFinding },
};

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
    return json(200, { email, roles, csrf, expiresAt });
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
  return match.handle(deps, request, session);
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

async function getOverview({ store, now }: AppDeps): Promise<Response> {
  const pipelines = await store.listPipelines();
  const [findings, scans] = await Promise.all([
    Promise.all(pipelines.map((p) => store.listFindings(p.pipeline))),
    Promise.all(pipelines.map((p) => store.listScans(p.pipeline, SCANS_PER_PIPELINE))),
  ]);
  return json(200, overview(pipelines, findings.flat(), scans.flat(), now()));
}

function pipelineParam(request: Request): string {
  const pipeline = request.query.get('pipeline') ?? '';
  if (pipeline === '' || pipeline.length > 300) throw new HttpError(400, 'invalid-query');
  return pipeline;
}

async function getPipeline({ store }: AppDeps, request: Request): Promise<Response> {
  const id = pipelineParam(request);
  const pipeline = (await store.listPipelines()).find((p) => p.pipeline === id);
  if (pipeline === undefined) throw new HttpError(404, 'not-found');
  const [findings, scans] = await Promise.all([
    store.listFindings(id),
    store.listScans(id, SCANS_PER_PIPELINE),
  ]);
  return json(200, pipelineDetail(pipeline, findings, scans));
}

async function getScans({ store }: AppDeps, request: Request): Promise<Response> {
  return json(200, { items: await store.listScans(pipelineParam(request), SCANS_PER_PIPELINE) });
}

async function getFindings({ store }: AppDeps, request: Request): Promise<Response> {
  const query = findingsQuery.safeParse(Object.fromEntries(request.query));
  if (!query.success) throw new HttpError(400, 'invalid-query');
  const wanted = query.data.pipeline;
  const pipelines = (await store.listPipelines()).filter(
    (p) => wanted === undefined || p.pipeline === wanted,
  );
  const rows = await Promise.all(pipelines.map((p) => store.listFindings(p.pipeline)));
  return json(200, selectFindings(rows.flat(), query.data, pipelines));
}

async function getFinding({ store }: AppDeps, request: Request): Promise<Response> {
  const fingerprint = request.query.get('fingerprint') ?? '';
  if (!/^[a-f0-9]{32}$/.test(fingerprint)) throw new HttpError(400, 'invalid-query');
  const pipeline = pipelineParam(request);
  const finding = await store.getFinding(pipeline, fingerprint);
  if (finding === undefined) throw new HttpError(404, 'not-found');
  const [siblings, pipelines] = await Promise.all([
    store.listFindings(pipeline),
    store.listPipelines(),
  ]);
  return json(200, findingDetail(finding, siblings, pipelines));
}
