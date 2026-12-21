import type { Finding } from '../model/finding.js';
import type { Severity } from '../severity/severity.js';

const LEVEL: Readonly<Record<Severity, string>> = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'note',
  info: 'none',
};

const SCORE: Readonly<Record<Severity, string>> = {
  critical: '9.5',
  high: '8.0',
  medium: '5.5',
  low: '2.0',
  info: '0.0',
};

export interface ToolDescriptor {
  name: string;
  version?: string | undefined;
}

/**
 * Builds the single, merged SARIF 2.1.0 log ShiftGuard publishes: one run per tool,
 * normalized severities, stable `partialFingerprints` and native `suppressions` for
 * accepted exceptions (so other SARIF viewers and GitHub code scanning understand them).
 */
export function toSarif(findings: readonly Finding[], tools: readonly ToolDescriptor[]): object {
  const runs = tools.map((tool) => {
    const own = findings.filter((f) => f.tool === tool.name);
    const ruleIds = [...new Set(own.map((f) => f.ruleId))];
    const rules = ruleIds.map((id) => {
      const sample = own.find((f) => f.ruleId === id);
      return {
        id,
        shortDescription: { text: sample?.title ?? id },
        ...(sample?.description === undefined
          ? {}
          : { fullDescription: { text: sample.description } }),
        ...(sample?.helpUri === undefined ? {} : { helpUri: sample.helpUri }),
        properties: {
          'security-severity': SCORE[sample?.severity ?? 'info'],
        },
      };
    });

    return {
      tool: {
        driver: {
          name: tool.name,
          ...(tool.version === undefined ? {} : { version: tool.version }),
          informationUri: 'https://github.com/jbherre/ShiftGuard',
          rules,
        },
      },
      results: own.map((f) => ({
        ruleId: f.ruleId,
        ruleIndex: ruleIds.indexOf(f.ruleId),
        level: LEVEL[f.severity],
        message: { text: f.message === '' ? f.title : f.message },
        ...(f.file === undefined
          ? {}
          : {
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: f.file, uriBaseId: '%SRCROOT%' },
                    ...(f.startLine === undefined
                      ? {}
                      : {
                          region: {
                            startLine: f.startLine,
                            ...(f.endLine === undefined ? {} : { endLine: f.endLine }),
                          },
                        }),
                  },
                },
              ],
            }),
        partialFingerprints: { 'shiftguard/v1': f.fingerprint },
        properties: {
          'shiftguard/severity': f.severity,
          'shiftguard/severitySource': f.severitySource,
          ...(f.score === undefined ? {} : { 'security-severity': String(f.score) }),
        },
        ...(f.suppression === undefined
          ? {}
          : {
              suppressions: [
                {
                  kind: 'external',
                  status: 'accepted',
                  justification: `${f.suppression.type}: ${f.suppression.reason}`,
                  properties: {
                    'shiftguard/exceptionId': f.suppression.exceptionId ?? null,
                    'shiftguard/approvedBy': f.suppression.approvedBy,
                    'shiftguard/expires': f.suppression.expires,
                  },
                },
              ],
            }),
      })),
    };
  });

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs,
  };
}
