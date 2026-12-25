/** Portal roles (docs/ARCHITECTURE.md §8). They match the Cognito group names. */
export const ROLES = ['Viewer', 'Developer', 'SecurityApprover', 'RiskOwner', 'Admin'] as const;
export type Role = (typeof ROLES)[number];

/** What each role may do. Every API route names one of these; there is no default. */
const PERMISSIONS = {
  'posture:read': ROLES,
  'portal:manage': ['Admin'],
  'requests:read': ROLES,
  'requests:create': ['Developer', 'SecurityApprover'],
  // Which of the two decides, and when, is in ../requests: it depends on the request.
  'requests:decide': ['SecurityApprover', 'RiskOwner'],
  'audit:read': ['SecurityApprover', 'RiskOwner', 'Admin'],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

/** Keeps known roles only: a group created by hand in the user pool grants nothing. */
export function parseRoles(groups: unknown): Role[] {
  if (!Array.isArray(groups)) return [];
  return ROLES.filter((role) => groups.includes(role));
}

export function can(roles: readonly Role[], permission: Permission): boolean {
  return PERMISSIONS[permission].some((role) => roles.includes(role));
}
