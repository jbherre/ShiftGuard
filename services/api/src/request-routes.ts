// The addresses of requests and the permission each one needs. Shared with the public demo.
import type { Permission } from '@shiftguard/core/roles';
import {
  createRequest,
  decideRequest,
  getAcceptedRisk,
  getRequest,
  listAudit,
  listRequests,
  requestOptions,
  resubmitRequest,
  type Call,
  type RequestDeps,
} from './requests.js';

export interface RequestRoute {
  permission: Permission;
  run: (deps: RequestDeps, call: Call) => Promise<unknown>;
}

export const REQUEST_ROUTES: Record<string, RequestRoute> = {
  'GET /api/requests': { permission: 'requests:read', run: listRequests },
  'GET /api/requests/risk': { permission: 'requests:read', run: getAcceptedRisk },
  'GET /api/request': { permission: 'requests:read', run: getRequest },
  'GET /api/request/options': { permission: 'requests:create', run: requestOptions },
  'POST /api/requests': { permission: 'requests:create', run: createRequest },
  'POST /api/request/resubmit': { permission: 'requests:create', run: resubmitRequest },
  // Its own requester may withdraw it: who can do each thing is decided in core.
  'POST /api/request/decision': { permission: 'requests:read', run: decideRequest },
  'GET /api/audit': { permission: 'audit:read', run: listAudit },
};
