import { z } from 'zod';
import { EXCEPTION_TYPES, TOOLS } from '../model/finding.js';
import { FAIL_THRESHOLDS, SEVERITIES } from '../severity/severity.js';

const WILDCARD = /[*?[\]{}]/;

const exactValue = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine(
    (v) => !WILDCARD.test(v),
    'Wildcards are not allowed: exceptions must be as narrow as possible',
  );

const repoPath = exactValue.refine(
  (v) => !v.startsWith('/') && !v.split('/').includes('..'),
  'Path must be relative to the repository root and must not contain ".."',
);

export const isoDate = z.preprocess(
  // YAML 1.1 parsers may turn dates into Date objects; accept both forms.
  (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
    // Date.parse takes February 30 as March 2.
    .refine((v) => {
      const date = new Date(`${v}T00:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(v);
    }, 'Invalid date'),
);

const person = z.string().trim().min(2).max(100);

export const exceptionScopeSchema = z.union([
  z.strictObject({
    fingerprint: z.string().regex(/^[a-f0-9]{32}$/, 'Expected a 32-char fingerprint'),
  }),
  z.strictObject({ rule: exactValue, path: repoPath }),
  z.strictObject({ rule: exactValue, package: exactValue }),
]);

export const exceptionSchema = z.strictObject({
  id: z
    .string()
    .regex(/^EXC-\d{4}-\d{4,6}$/, 'Expected an id like EXC-2026-0042')
    .optional(),
  type: z.enum(EXCEPTION_TYPES),
  scope: exceptionScopeSchema,
  reason: z.string().trim().min(10, 'Explain the reason (at least 10 characters)').max(1000),
  approvedBy: z
    .union([person, z.array(person).min(1).max(5)])
    .transform((v) => (Array.isArray(v) ? v : [v])),
  ticket: z.url({ protocol: /^https$/ }).optional(),
  expires: isoDate,
});

const globPattern = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (v) => !v.startsWith('/') && !v.split('/').includes('..'),
    'Exclude patterns must be relative to the repository root',
  );

/** A file or folder inside the repository (checked again on disk by the task). */
const rulePath = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .regex(/^[\w./-]+$/, 'Use a plain relative path (letters, digits, . _ - /)')
  .refine(
    (v) => !v.startsWith('/') && !v.split('/').includes('..'),
    'Paths must be relative to the repository root',
  );

export const configSchema = z.strictObject({
  version: z.literal(1),
  /** "auto" runs each tool only when the repository has files it covers. */
  tools: z
    .union([z.literal('auto'), z.array(z.enum(TOOLS)).min(1).max(TOOLS.length)], {
      error: `Use "auto" or a list of: ${TOOLS.join(', ')}`,
    })
    .optional(),
  failOnSeverity: z.enum(FAIL_THRESHOLDS).optional(),
  exclude: z.array(globPattern).max(100).optional(),
  severityOverrides: z
    .record(z.string().regex(/^[A-Za-z0-9_.:/-]{1,200}$/, 'Invalid rule id'), z.enum(SEVERITIES))
    .optional(),
  exceptions: z.array(exceptionSchema).max(500).optional(),
  /** Extra Opengrep/Semgrep rules kept in the repository, added to the built-in pack. */
  opengrep: z
    .strictObject({
      rules: z.array(rulePath).min(1).max(20),
    })
    .optional(),
});

export type ShiftGuardConfig = z.infer<typeof configSchema>;
export type ExceptionEntry = z.infer<typeof exceptionSchema>;
export type ExceptionScope = z.infer<typeof exceptionScopeSchema>;
