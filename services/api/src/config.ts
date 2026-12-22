import { z } from 'zod';

/**
 * Written by Terraform to an SSM parameter once CloudFront and the user pool exist. It cannot be
 * a Lambda environment variable: the distribution's domain depends on this function's URL.
 */
export const portalConfigSchema = z.object({
  /** https://<distribution>.cloudfront.net, no trailing slash. */
  origin: z.url({ protocol: /^https$/ }).refine((v) => new URL(v).origin === v),
  issuer: z.url({ protocol: /^https$/ }),
  /** Base URL of the managed login pages, no trailing slash. */
  loginUrl: z.url({ protocol: /^https$/ }).refine((v) => new URL(v).origin === v),
  clientId: z.string().min(1).max(200),
});

export type PortalConfig = z.infer<typeof portalConfigSchema>;
