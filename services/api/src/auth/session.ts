import { createHash, randomBytes } from 'node:crypto';
import type { Role } from '@shiftguard/core/roles';
import type { Identity } from './oidc.js';

/** Absolute lifetime. Also the longest a removed role keeps working, so it stays short. */
export const SESSION_SECONDS = 4 * 3600;
export const IDLE_SECONDS = 30 * 60;
/** Avoids one write per request. */
export const TOUCH_SECONDS = 5 * 60;

/** What an administrator chose to see: the real tables, or invented pipelines. */
export type DataSource = 'real' | 'sample';

export interface Session {
  /** SHA-256 of the cookie: reading the table does not give a usable session. */
  id: string;
  subject: string;
  email: string;
  roles: Role[];
  csrf: string;
  lastUsed: number;
  /** Missing: real. */
  dataSource?: DataSource;
  /** Epoch seconds; also the DynamoDB TTL. */
  expiresAt: number;
}

export const sessionId = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export function newSession(who: Identity, now: number): { token: string; session: Session } {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    session: {
      id: sessionId(token),
      ...who,
      csrf: randomBytes(32).toString('base64url'),
      lastUsed: now,
      expiresAt: now + SESSION_SECONDS,
    },
  };
}

export const dataSourceOf = (s: Session): DataSource => s.dataSource ?? 'real';

/** DynamoDB deletes expired items hours later, so expiry is always checked here. */
export const isLive = (s: Session, now: number): boolean =>
  now < s.expiresAt && now - s.lastUsed < IDLE_SECONDS;
