import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  LoginError,
  authorizeUrl,
  completeLogin,
  decodeAttempt,
  encodeAttempt,
  logoutUrl,
  newAttempt,
  safeReturn,
} from '../src/auth/oidc.js';
import { portalConfigSchema } from '../src/config.js';

const config = portalConfigSchema.parse({
  origin: 'https://portal.example.test',
  issuer: 'https://issuer.example.test/pool',
  loginUrl: 'https://login.example.test',
  clientId: 'client-1',
});
const attempt = newAttempt('/findings?severity=high');

type Keys = Awaited<ReturnType<typeof generateKeyPair>>;
let good: Keys;
let other: Keys;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  good = await generateKeyPair('RS256');
  other = await generateKeyPair('RS256');
  jwks = createLocalJWKSet({
    keys: [{ ...(await exportJWK(good.publicKey)), kid: 'k1', alg: 'RS256' }],
  });
});

interface TokenOptions {
  claims?: JWTPayload;
  issuer?: string;
  audience?: string;
  expires?: string;
  key?: Keys;
}

function idToken(o: TokenOptions = {}): Promise<string> {
  return new SignJWT({
    email: 'ana@example.test',
    token_use: 'id',
    nonce: attempt.nonce,
    'cognito:groups': ['Developer', 'made-up'],
    ...o.claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject('user-1')
    .setIssuedAt()
    .setIssuer(o.issuer ?? config.issuer)
    .setAudience(o.audience ?? config.clientId)
    .setExpirationTime(o.expires ?? '5m')
    .sign((o.key ?? good).privateKey);
}

const answer = (body: unknown, status = 200) =>
  (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as typeof fetch;

const login = async (o?: TokenOptions) =>
  completeLogin(config, attempt, 'code', jwks, answer({ id_token: await idToken(o) }));

describe('login', () => {
  it('sends the browser to log in with PKCE, state and nonce', () => {
    const url = new URL(authorizeUrl(config, attempt));
    expect(url.origin + url.pathname).toBe('https://login.example.test/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      redirect_uri: 'https://portal.example.test/api/auth/callback',
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge_method: 'S256',
    });
    // The verifier itself never leaves the server and the HttpOnly cookie.
    expect(url.href).not.toContain(attempt.verifier);
    expect(new URL(logoutUrl(config)).searchParams.get('logout_uri')).toBe(`${config.origin}/`);
  });

  it('returns the identity with known roles only', async () => {
    let sent: URLSearchParams | undefined;
    const token = await idToken();
    const who = await completeLogin(config, attempt, 'the-code', jwks, (_url, init) => {
      sent = init?.body as URLSearchParams;
      return Promise.resolve(new Response(JSON.stringify({ id_token: token })));
    });
    expect(who).toEqual({ subject: 'user-1', email: 'ana@example.test', roles: ['Developer'] });
    expect(sent?.get('code_verifier')).toBe(attempt.verifier);
    expect(sent?.has('client_secret')).toBe(false);
  });

  it('rejects tokens that are not for this login', async () => {
    const bad: [string, TokenOptions][] = [
      ['another key', { key: other }],
      ['another issuer', { issuer: 'https://evil.example.test' }],
      ['another client', { audience: 'client-2' }],
      ['expired', { expires: '-1m' }],
      ['another login', { claims: { nonce: 'x' } }],
      ['an access token', { claims: { token_use: 'access' } }],
      ['no email', { claims: { email: undefined } }],
    ];
    for (const [why, options] of bad) {
      await expect(login(options), why).rejects.toBeInstanceOf(LoginError);
    }
  });

  it('rejects unsigned tokens and unexpected answers', async () => {
    const part = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const unsigned = `${part({ alg: 'none' })}.${part({ iss: config.issuer })}.`;
    for (const fetcher of [
      answer({ id_token: unsigned }),
      answer({}),
      answer({ error: 'invalid_grant' }, 400),
    ]) {
      await expect(completeLogin(config, attempt, 'c', jwks, fetcher)).rejects.toBeInstanceOf(
        LoginError,
      );
    }
  });
});

describe('login cookie', () => {
  it('round-trips, and rejects anything malformed', () => {
    expect(decodeAttempt(encodeAttempt(attempt))).toEqual(attempt);
    for (const bad of [undefined, '', '%%%', 'e30', 'x'.repeat(3000)]) {
      expect(decodeAttempt(bad)).toBeUndefined();
    }
    const evil = encodeAttempt({ ...attempt, returnTo: 'https://evil.test' });
    expect(decodeAttempt(evil)?.returnTo).toBe('/');
  });

  it('only returns to pages of the portal', () => {
    expect(safeReturn('/findings?q=a%20b')).toBe('/findings?q=a%20b');
    for (const bad of [
      null,
      '',
      'https://evil.test',
      '//evil.test',
      '/\\evil.test',
      '/a\r\nset-cookie: x=1',
      '/api/auth/login',
      `/${'a'.repeat(600)}`,
    ]) {
      expect(safeReturn(bad), String(bad)).toBe('/');
    }
  });
});
