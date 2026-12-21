import type { ShiftGuardConfig, ExceptionEntry } from '../config/schema.js';
import { TOOLS, type ToolName } from '../model/finding.js';
import { isFailThreshold, type FailThreshold, type Severity } from '../severity/severity.js';

/** With no tools configured, every supported scanner runs. */
export const DEFAULT_TOOLS: readonly ToolName[] = TOOLS;
export const DEFAULT_FAIL_ON: FailThreshold = 'high';

export type SettingSource = 'input' | 'config' | 'default';

export interface EffectivePolicy {
  tools: ToolName[];
  failOnSeverity: FailThreshold;
  exclude: string[];
  severityOverrides: Record<string, Severity>;
  exceptions: ExceptionEntry[];
  sources: { tools: SettingSource; failOnSeverity: SettingSource };
}

/** Raw task inputs; empty string means "not set". */
export interface PolicyInputs {
  tools?: string | undefined;
  failOnSeverity?: string | undefined;
}

export type PolicyResult = { ok: true; policy: EffectivePolicy } | { ok: false; errors: string[] };

/**
 * Precedence: explicit task input → shiftguard.yml → defaults.
 * The source of each setting is kept so the run log can show *why* a policy applies
 * (a quiet downgrade to `none` must be visible).
 */
export function resolvePolicy(inputs: PolicyInputs, config?: ShiftGuardConfig): PolicyResult {
  const errors: string[] = [];

  let tools: ToolName[] = [...DEFAULT_TOOLS];
  let toolsSource: SettingSource = 'default';
  const rawTools = inputs.tools?.trim() ?? '';
  if (rawTools !== '') {
    const parsed = parseToolList(rawTools);
    if (parsed.unknown.length > 0) {
      errors.push(
        `Unknown tool(s) in input "tools": ${parsed.unknown.join(', ')}. Supported: ${TOOLS.join(', ')}`,
      );
    }
    tools = parsed.tools;
    toolsSource = 'input';
  } else if (config?.tools !== undefined) {
    tools = [...new Set(config.tools)];
    toolsSource = 'config';
  }
  if (tools.length === 0 && errors.length === 0) {
    errors.push('At least one tool must be enabled');
  }

  let failOnSeverity: FailThreshold = DEFAULT_FAIL_ON;
  let failSource: SettingSource = 'default';
  const rawFail = inputs.failOnSeverity?.trim().toLowerCase() ?? '';
  if (rawFail !== '') {
    if (isFailThreshold(rawFail)) {
      failOnSeverity = rawFail;
      failSource = 'input';
    } else {
      errors.push(
        `Invalid input "failOnSeverity": "${rawFail}". Use critical, high, medium or none`,
      );
    }
  } else if (config?.failOnSeverity !== undefined) {
    failOnSeverity = config.failOnSeverity;
    failSource = 'config';
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    policy: {
      tools,
      failOnSeverity,
      exclude: config?.exclude ?? [],
      severityOverrides: config?.severityOverrides ?? {},
      exceptions: config?.exceptions ?? [],
      sources: { tools: toolsSource, failOnSeverity: failSource },
    },
  };
}

function parseToolList(raw: string): { tools: ToolName[]; unknown: string[] } {
  const names = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t !== '');
  const tools: ToolName[] = [];
  const unknown: string[] = [];
  for (const name of names) {
    if ((TOOLS as readonly string[]).includes(name)) {
      if (!tools.includes(name as ToolName)) {
        tools.push(name as ToolName);
      }
    } else {
      unknown.push(name.slice(0, 50));
    }
  }
  return { tools, unknown };
}
