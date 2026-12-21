import type { Severity } from './severity.js';

/**
 * Opinionated default severities for Checkov rules.
 *
 * Checkov open source does not ship severities (they require a Prisma Cloud API key),
 * so every result arrives as level "error". Treating all of them as high would make the
 * gate useless, so ShiftGuard ships this curated map. Rules not listed fall back to
 * `TOOL_DEFAULT_SEVERITY`. Teams can override any rule in shiftguard.yml
 * (`severityOverrides`).
 *
 * Criteria: critical = direct compromise or credential exposure; high = exposure to the
 * internet or missing access control; medium = missing encryption or hardening with a
 * plausible attack path; low = defense in depth, resilience or observability.
 */
export const CHECKOV_SEVERITY: Readonly<Record<string, Severity>> = {
  // Credentials and secrets
  CKV_AWS_41: 'critical', // hardcoded AWS access keys in provider
  CKV_AWS_45: 'high', // secrets in Lambda environment variables
  CKV_AWS_46: 'high', // secrets in EC2 user data
  // IAM
  CKV_AWS_1: 'high', // IAM policy with *:* admin privileges
  CKV_AWS_62: 'high', // IAM role allows *:* admin privileges
  CKV_AWS_63: 'high', // IAM policy allows * actions
  CKV_AWS_40: 'low', // IAM policies attached directly to users
  // S3
  CKV_AWS_20: 'high', // S3 bucket ACL allows public READ
  CKV_AWS_57: 'critical', // S3 bucket ACL allows public WRITE
  CKV_AWS_53: 'high', // S3 block public ACLs disabled
  CKV_AWS_54: 'high', // S3 block public policy disabled
  CKV_AWS_55: 'high', // S3 ignore public ACLs disabled
  CKV_AWS_56: 'high', // S3 restrict public buckets disabled
  CKV2_AWS_6: 'high', // S3 bucket without public access block
  CKV_AWS_19: 'medium', // S3 bucket not encrypted at rest
  CKV_AWS_145: 'low', // S3 not encrypted with KMS CMK
  CKV_AWS_18: 'low', // S3 access logging disabled
  CKV_AWS_21: 'low', // S3 versioning disabled
  CKV_AWS_144: 'low', // S3 cross-region replication disabled
  CKV2_AWS_61: 'info', // S3 lifecycle configuration missing
  CKV2_AWS_62: 'info', // S3 event notifications missing
  // Network
  CKV_AWS_24: 'high', // security group allows SSH from 0.0.0.0/0
  CKV_AWS_25: 'high', // security group allows RDP from 0.0.0.0/0
  CKV_AWS_277: 'high', // security group allows all ports from 0.0.0.0/0
  CKV_AWS_260: 'medium', // security group allows HTTP from 0.0.0.0/0
  CKV_AWS_382: 'low', // security group unrestricted egress
  CKV_AWS_23: 'low', // security group rule without description
  CKV2_AWS_5: 'low', // security group not attached to a resource
  // Databases
  CKV_AWS_17: 'high', // RDS instance publicly accessible
  CKV_AWS_16: 'medium', // RDS storage not encrypted
  CKV_AWS_161: 'medium', // RDS IAM authentication disabled
  CKV_AWS_293: 'low', // RDS deletion protection disabled
  CKV_AWS_157: 'low', // RDS Multi-AZ disabled
  CKV_AWS_129: 'low', // RDS logs not exported
  CKV_AWS_226: 'low', // RDS auto minor version upgrade disabled
  CKV_AWS_118: 'low', // RDS enhanced monitoring disabled
  // Storage, keys and logging
  CKV_AWS_3: 'medium', // EBS volume not encrypted
  CKV_AWS_189: 'low', // EBS not encrypted with KMS CMK
  CKV_AWS_7: 'medium', // KMS key rotation disabled
  CKV_AWS_67: 'medium', // CloudTrail not multi-region
  CKV_AWS_39: 'high', // EKS public endpoint enabled
  // Dockerfile
  CKV_DOCKER_1: 'medium', // port 22 exposed
  CKV_DOCKER_2: 'low', // no HEALTHCHECK
  CKV_DOCKER_3: 'medium', // container runs as root (no USER)
  CKV_DOCKER_4: 'low', // ADD used instead of COPY
  CKV_DOCKER_7: 'medium', // base image uses :latest
  CKV_DOCKER_8: 'medium', // last USER is root
};

/**
 * Gitleaks reports no severity. A leaked secret is at least high; credentials that give
 * direct access to cloud accounts, source code, package registries or signing keys are
 * critical. Matched by rule-id prefix (Gitleaks names rules "<provider>-<kind>").
 */
export const GITLEAKS_CRITICAL_PREFIXES: readonly string[] = [
  'private-key',
  'aws-',
  'gcp-',
  'azure-',
  'alibaba-',
  'digitalocean-',
  'github-',
  'gitlab-',
  'bitbucket-',
  'npm-access-token',
  'pypi-upload-token',
  'rubygems-api-token',
  'nuget-',
  'hashicorp-tf-api-token',
  'vault-',
  'kubernetes-secret',
  'stripe-access-token',
  'openai-api-key',
  'anthropic-',
];

/** Fallback severity for a tool when nothing else says how severe a result is. */
export const TOOL_DEFAULT_SEVERITY: Readonly<Record<string, Severity>> = {
  checkov: 'medium',
  gitleaks: 'high',
};

export function builtinSeverity(tool: string, ruleId: string): Severity | undefined {
  switch (tool) {
    case 'checkov':
      return CHECKOV_SEVERITY[ruleId] ?? TOOL_DEFAULT_SEVERITY[tool];
    case 'gitleaks':
      return GITLEAKS_CRITICAL_PREFIXES.some((p) => ruleId.startsWith(p))
        ? 'critical'
        : TOOL_DEFAULT_SEVERITY[tool];
    default:
      return undefined;
  }
}
