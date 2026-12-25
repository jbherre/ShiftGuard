// Request and response shapes of a Lambda function URL, reduced to what the API uses.
import { timingSafeEqual } from 'node:crypto';
import { HttpError } from './errors.js';

export interface Request {
  method: string;
  path: string;
  query: URLSearchParams;
  /** Lower-case names. */
  headers: Record<string, string | undefined>;
  cookies: Map<string, string>;
  body?: string;
}

export interface Response {
  status: number;
  headers: Record<string, string>;
  cookies?: string[];
  body?: string;
}

// Personal data and session state: never cached by CloudFront or the browser.
const NO_STORE = { 'cache-control': 'no-store' };

export function json(status: number, body: unknown, cookies?: string[]): Response {
  return {
    status,
    headers: { ...NO_STORE, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
    ...(cookies === undefined ? {} : { cookies }),
  };
}

const MAX_BODY = 20_000;

/** JSON only: a form of another site can send other types, not this one. */
export function readJson({ headers, body }: Request): unknown {
  const type = headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(415, 'json-only');
  if (body === undefined || body.length > MAX_BODY) throw new HttpError(400, 'invalid-request');
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new HttpError(400, 'invalid-request');
  }
}

export function redirect(location: string, cookies: string[]): Response {
  return { status: 302, headers: { ...NO_STORE, location }, cookies };
}

export function parseCookies(list: readonly string[]): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const item of list) {
    const at = item.indexOf('=');
    if (at > 0) cookies.set(item.slice(0, at).trim(), item.slice(at + 1).trim());
  }
  return cookies;
}

/**
 * __Host-: the browser only accepts it over https, for this exact host and for every path, so
 * another subdomain cannot plant it.
 */
export function setCookie(
  name: string,
  value: string,
  sameSite: 'Strict' | 'Lax',
  maxAgeSeconds: number,
): string {
  return `__Host-${name}=${value}; Path=/; Secure; HttpOnly; SameSite=${sameSite}; Max-Age=${String(maxAgeSeconds)}`;
}

export function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
