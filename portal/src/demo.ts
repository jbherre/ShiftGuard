// The public demo: the queries of the API over the sample, inside the page. It has no server, no
// accounts and no way to reach real data.
import { HttpError } from '../../services/api/src/errors.js';
import { READS } from '../../services/api/src/reads.js';
import { sampleStore } from '../../services/api/src/sample.js';

const now = () => new Date();
const store = sampleStore(now());

export async function answer(path: string): Promise<{ status: number; body: unknown }> {
  const url = new URL(path, 'https://demo.invalid');
  if (url.pathname === '/api/auth/me') {
    return {
      status: 200,
      body: { email: '', roles: ['Viewer'], csrf: '', expiresAt: 0, data: 'sample' },
    };
  }
  const read = Object.hasOwn(READS, url.pathname) ? READS[url.pathname] : undefined;
  if (read === undefined) return { status: 404, body: null };
  try {
    return { status: 200, body: await read({ store, now }, url.searchParams) };
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, body: null };
    throw error;
  }
}
