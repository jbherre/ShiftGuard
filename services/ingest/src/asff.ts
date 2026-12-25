// ShiftGuard findings in the AWS Security Finding Format (ASFF), for BatchImportFindings.
import type { AwsSecurityFinding } from '@aws-sdk/client-securityhub';
import type { ReportFinding } from '@shiftguard/core/report-schema';
import type { ReportKey } from './key.js';

export type FindingStatus = 'active' | 'suppressed' | 'fixed';

/** What is kept per finding in DynamoDB: enough to rebuild its ASFF record later. */
export interface StoredFinding {
  pipeline: string;
  fingerprint: string;
  status: FindingStatus;
  tool: string;
  ruleId: string;
  title: string;
  severity: ReportFinding['severity'];
  description?: string;
  file?: string;
  startLine?: number;
  helpUri?: string;
  cve?: string;
  cwe?: string[];
  packageName?: string;
  installedVersion?: string;
  fixedVersion?: string;
  firstSeen: string;
  lastSeen: string;
  lastBuildId: number;
  /** Set when it disappears from a later scan; cleared if it comes back. */
  fixedAt?: string;
  reopenedAt?: string;
  suppressionNote?: string;
  /** The entry of shiftguard.yml that applies: the portal compares it with its requests. */
  exceptionId?: string;
  /** "override": the repository itself changed the severity. */
  severitySource?: string;
}

export interface AsffContext {
  accountId: string;
  region: string;
  /** Partition of the Lambda's ARN: aws, aws-us-gov or aws-cn. */
  partition: string;
}

const LABEL = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
  info: 'INFORMATIONAL',
} as const;

/** Security Hub limits (ASFF): Title 256, Description 1024, Id / GeneratorId 512. */
const cut = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

export function productArn(ctx: AsffContext): string {
  // "default" product: findings imported by the account itself (no partner integration).
  return `arn:${ctx.partition}:securityhub:${ctx.region}:${ctx.accountId}:product/${ctx.accountId}/default`;
}

export function findingId(pipeline: string, fingerprint: string): string {
  return cut(`shiftguard/${pipeline}/${fingerprint}`, 512);
}

function types(f: Pick<StoredFinding, 'tool' | 'cve'>): string[] {
  if (f.cve !== undefined) return ['Software and Configuration Checks/Vulnerabilities/CVE'];
  if (f.tool === 'gitleaks') return ['Sensitive Data Identifications/Passwords'];
  if (f.tool === 'checkov') {
    return ['Software and Configuration Checks/Industry and Regulatory Standards'];
  }
  return ['Software and Configuration Checks/Vulnerabilities'];
}

function reopened(
  previous: StoredFinding | undefined,
  seenAt: string,
): Pick<StoredFinding, 'reopenedAt'> {
  const at = previous?.status === 'fixed' ? seenAt : previous?.reopenedAt;
  return at === undefined ? {} : { reopenedAt: at };
}

/** From a validated report finding to the record kept in DynamoDB. */
export function toStored(
  f: ReportFinding,
  key: ReportKey,
  seenAt: string,
  previous: StoredFinding | undefined,
): StoredFinding {
  const s = f.suppression;
  return {
    pipeline: key.pipeline,
    fingerprint: f.fingerprint,
    status: s === undefined ? 'active' : 'suppressed',
    tool: f.tool,
    ruleId: f.ruleId,
    title: f.title,
    severity: f.severity,
    severitySource: f.severitySource,
    ...(f.description === undefined ? {} : { description: cut(f.description, 1024) }),
    ...(f.file === undefined ? {} : { file: f.file }),
    ...(f.startLine === undefined ? {} : { startLine: f.startLine }),
    ...(f.helpUri === undefined ? {} : { helpUri: f.helpUri }),
    ...(f.cve === undefined ? {} : { cve: f.cve }),
    ...(f.cwe === undefined ? {} : { cwe: f.cwe }),
    ...(f.package === undefined
      ? {}
      : {
          packageName: f.package.name,
          ...(f.package.installedVersion === undefined
            ? {}
            : { installedVersion: f.package.installedVersion }),
          ...(f.package.fixedVersion === undefined ? {} : { fixedVersion: f.package.fixedVersion }),
        }),
    firstSeen: previous?.firstSeen ?? seenAt,
    lastSeen: seenAt,
    lastBuildId: key.buildId,
    ...reopened(previous, seenAt),
    ...(s === undefined
      ? {}
      : {
          ...(s.exceptionId === undefined ? {} : { exceptionId: s.exceptionId }),
          suppressionNote: cut(
            `ShiftGuard ${s.type}${s.exceptionId === undefined ? '' : ` ${s.exceptionId}`}: ${s.reason} (approved by ${s.approvedBy.join(', ')}; expires ${s.expires})`,
            512,
          ),
        }),
  };
}

/**
 * The ASFF record of a stored finding. A fixed finding is sent once more with RecordState
 * ARCHIVED, which is how a provider tells Security Hub the issue is gone.
 */
export function toAsff(f: StoredFinding, ctx: AsffContext, updatedAt: string): AwsSecurityFinding {
  const [organization = '', project = ''] = f.pipeline.split('/');
  const severity = { Label: LABEL[f.severity], Original: f.severity };
  const location =
    f.file === undefined
      ? ''
      : `${f.file}${f.startLine === undefined ? '' : `:${String(f.startLine)}`}`;
  const description =
    f.description ??
    `${f.title}${location === '' ? '' : ` in ${location}`} (${f.tool} ${f.ruleId})`;
  const recommendation =
    f.fixedVersion !== undefined && f.packageName !== undefined
      ? `Upgrade ${f.packageName} to ${f.fixedVersion}.`
      : `Review ${f.ruleId} reported by ${f.tool}.`;

  return {
    SchemaVersion: '2018-10-08',
    Id: findingId(f.pipeline, f.fingerprint),
    ProductArn: productArn(ctx),
    ProductName: 'ShiftGuard',
    CompanyName: 'ShiftGuard',
    GeneratorId: cut(`shiftguard/${f.tool}/${f.ruleId}`, 512),
    AwsAccountId: ctx.accountId,
    Types: types(f),
    CreatedAt: f.firstSeen,
    UpdatedAt: updatedAt,
    FirstObservedAt: f.firstSeen,
    LastObservedAt: f.lastSeen,
    Severity: severity,
    FindingProviderFields: { Severity: severity, Types: types(f) },
    Title: cut(f.title, 256),
    Description: cut(description, 1024),
    Remediation: {
      Recommendation: {
        Text: cut(recommendation, 512),
        ...(f.helpUri?.startsWith('https://') === true && f.helpUri.length <= 512
          ? { Url: f.helpUri }
          : {}),
      },
    },
    ProductFields: {
      'shiftguard/Tool': f.tool,
      'shiftguard/RuleId': cut(f.ruleId, 1024),
      'shiftguard/Pipeline': f.pipeline,
      'shiftguard/BuildId': String(f.lastBuildId),
      ...(f.cwe === undefined || f.cwe.length === 0 ? {} : { 'shiftguard/CWE': f.cwe.join(',') }),
    },
    Resources: [
      {
        Type: 'Other',
        Id: cut(`azure-devops://${f.pipeline}${location === '' ? '' : `/${location}`}`, 512),
        Details: {
          Other: {
            Organization: organization,
            Project: project,
            ...(f.file === undefined ? {} : { File: cut(f.file, 1024) }),
          },
        },
      },
    ],
    ...(f.cve === undefined
      ? {}
      : {
          Vulnerabilities: [
            {
              Id: f.cve,
              ...(f.packageName === undefined
                ? {}
                : {
                    VulnerablePackages: [
                      {
                        Name: f.packageName,
                        ...(f.installedVersion === undefined
                          ? {}
                          : { Version: f.installedVersion }),
                        ...(f.fixedVersion === undefined ? {} : { FixedInVersion: f.fixedVersion }),
                      },
                    ],
                  }),
            },
          ],
        }),
    RecordState: f.status === 'fixed' ? 'ARCHIVED' : 'ACTIVE',
  };
}
