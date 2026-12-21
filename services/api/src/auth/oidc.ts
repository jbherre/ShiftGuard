// OpenID Connect authorization code flow with PKCE, run by the server. The client is public
// (no client secret to store): PKCE, state and nonce bind the code to this browser.
import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { parseRoles, type Role } from '@shiftguard/core/roles';
import type { PortalConfig } from '../config.js';

export interface LoginAttempt {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
}

export interface Identity {
  subject: string;
  email: string;
  roles: Role[];
}

export class LoginError extends Error {}

const random = () => randomBytes(32).toString('base64url');

export function newAttempt(returnTo: string | null): LoginAttempt {
  return { state: random(), nonce: random(), verifier: random(), returnTo: safeReturn(returnTo) };
}

/** Only paths of this site: "//evil.test" and "/\evil.test" leave it. */
export function safeReturn(value: string | null): string {
  if (value === null || value.length > 500 || !/^\/(?![/\\])[\x21-\x7e]*$/.test(value)) return '/';
  return value.startsWith('/api/') ? '/' : value;
}

const attemptSchema = z.object({
  state: z.string().length(43),
  nonce: z.string().length(43),
  verifier: z.string().length(43),
  returnTo: z.string().max(500),
});

export const encodeAttempt = (attempt: LoginAttempt): string =>
  Buffer.from(JSON.stringify(attempt)).toString('base64url');

export function decodeAttempt(value: string | undefined): LoginAttempt | undefined {
  if (value === undefined || value.length > 2000) return undefined;
  try {
    const parsed = attemptSchema.safeParse(
      JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
    );
    if (!parsed.success) return undefined;
    // The cookie comes from the browser: check the path again.
    return { ...parsed.data, returnTo: safeReturn(parsed.data.returnTo) };
  } catch {
    return undefined;
  }
}

export const callbackUrl = (config: PortalConfig): string => `${config.origin}/api/auth/callback`;

export function authorizeUrl(config: PortalConfig, attempt: LoginAttempt): string {
  const url = new URL('/oauth2/authorize', config.loginUrl);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: callbackUrl(config),
    scope: 'openid email',
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: createHash('sha256').update(attempt.verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  return url.href;
}

export function logoutUrl(config: PortalConfig): string {
  const url = new URL('/logout', config.loginUrl);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    logout_uri: `${config.origin}/`,
  }).toString();
  return url.href;
}

const tokenSchema = z.object({ id_token: z.string().max(20_000) });
const claimsSchema = z.object({
  sub: z.string().min(1).max(200),
  email: z.string().min(3).max(320),
  nonce: z.string(),
  token_use: z.literal('id'),
  'cognito:groups': z.array(z.string()).optional(),
});

/**
 * Trades the code for an ID token and returns who logged in. Every token is dropped here: the
 * portal calls nothing on the user's behalf, so there is none to store or leak.
 */
export async function completeLogin(
  config: PortalConfig,
  attempt: LoginAttempt,
  code: string,
  keys: JWTVerifyGetKey,
  fetcher: typeof fetch = fetch,
): Promise<Identity> {
  const response = await fetcher(new URL('/oauth2/token', config.loginUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      code,
      redirect_uri: callbackUrl(config),
      code_verifier: attempt.verifier,
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  // The body can echo the code: only the status is reported.
  if (!response.ok) throw new LoginError(`token endpoint answered ${String(response.status)}`);
  const token = tokenSchema.safeParse(await response.json());
  if (!token.success) throw new LoginError('unexpected token response');

  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(token.data.id_token, keys, {
      issuer: config.issuer,
      audience: config.clientId,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat'],
    }));
  } catch {
    throw new LoginError('the ID token is not valid');
  }
  const claims = claimsSchema.safeParse(payload);
  if (!claims.success) throw new LoginError('the ID token lacks expected claims');
  if (claims.data.nonce !== attempt.nonce) throw new LoginError('nonce mismatch');
  return {
    subject: claims.data.sub,
    email: claims.data.email,
    roles: parseRoles(claims.data['cognito:groups']),
  };
}
