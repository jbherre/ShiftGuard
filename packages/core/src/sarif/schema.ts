import { z } from 'zod';

/**
 * Minimal SARIF 2.1.0 schema: only the fields ShiftGuard reads.
 * Unknown fields are allowed (loose objects) because scanners add their own,
 * but every field we *use* is type-checked: SARIF is untrusted input.
 */
const message = z.looseObject({
  text: z.string().optional(),
  markdown: z.string().optional(),
});

const region = z.looseObject({
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  snippet: z.looseObject({ text: z.string().optional() }).optional(),
});

const artifactLocation = z.looseObject({
  uri: z.string().optional(),
  uriBaseId: z.string().optional(),
});

const location = z.looseObject({
  physicalLocation: z
    .looseObject({
      artifactLocation: artifactLocation.optional(),
      region: region.optional(),
    })
    .optional(),
  message: message.optional(),
});

const propertyBag = z.record(z.string(), z.unknown());

const rule = z.looseObject({
  id: z.string(),
  name: z.string().optional(),
  shortDescription: message.optional(),
  fullDescription: message.optional(),
  helpUri: z.string().optional(),
  defaultConfiguration: z.looseObject({ level: z.string().optional() }).optional(),
  properties: propertyBag.optional(),
});

const result = z.looseObject({
  ruleId: z.string().optional(),
  ruleIndex: z.number().int().nonnegative().optional(),
  level: z.string().optional(),
  message: message,
  locations: z.array(location).optional(),
  partialFingerprints: z.record(z.string(), z.string()).optional(),
  properties: propertyBag.optional(),
});

const run = z.looseObject({
  tool: z.looseObject({
    driver: z.looseObject({
      name: z.string(),
      version: z.string().optional(),
      semanticVersion: z.string().optional(),
      rules: z.array(rule).optional(),
    }),
  }),
  results: z.array(result).max(100_000).optional(),
  originalUriBaseIds: z
    .record(z.string(), z.looseObject({ uri: z.string().optional() }))
    .optional(),
});

export const sarifLogSchema = z.looseObject({
  version: z.literal('2.1.0'),
  runs: z.array(run).max(50),
});

export type SarifLog = z.infer<typeof sarifLogSchema>;
export type SarifRun = z.infer<typeof run>;
export type SarifResult = z.infer<typeof result>;
export type SarifRule = z.infer<typeof rule>;
