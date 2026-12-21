import { parseDocument } from 'yaml';
import { configSchema, type ShiftGuardConfig } from './schema.js';

export const MAX_CONFIG_BYTES = 256 * 1024;

export type ConfigResult = { ok: true; config: ShiftGuardConfig } | { ok: false; errors: string[] };

/**
 * Parses shiftguard.yml. The file comes from the repository, so it is untrusted:
 * size limit, YAML 1.2 core schema (no custom tags), alias limit (no "billion laughs"),
 * duplicate keys rejected, then strict schema validation.
 */
export function parseConfig(text: string): ConfigResult {
  if (new TextEncoder().encode(text).length > MAX_CONFIG_BYTES) {
    return {
      ok: false,
      errors: [`shiftguard.yml is larger than ${String(MAX_CONFIG_BYTES / 1024)} KB`],
    };
  }

  let raw: unknown;
  try {
    const doc = parseDocument(text, {
      schema: 'core',
      customTags: [],
      uniqueKeys: true,
      strict: true,
      prettyErrors: true,
      logLevel: 'silent',
    });
    // Warnings (e.g. unknown tags such as !!js/function) are treated as errors.
    const problem = doc.errors[0] ?? doc.warnings[0];
    if (problem !== undefined) {
      throw problem;
    }
    raw = doc.toJS({ maxAliasCount: 50 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      errors: [`shiftguard.yml is not valid YAML: ${message.split('\n')[0] ?? ''}`],
    };
  }

  const parsed = configSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map(
        (issue) => `${issue.path.length > 0 ? issue.path.join('.') : '(root)'}: ${issue.message}`,
      ),
    };
  }
  return { ok: true, config: parsed.data };
}
