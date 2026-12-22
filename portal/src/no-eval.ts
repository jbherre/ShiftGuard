// Imported first, before any schema exists: zod compiles its checks with new Function, which the
// CSP of this page forbids. Without this it still works, but every visit logs a violation.
import { config } from 'zod';

config({ jitless: true });
