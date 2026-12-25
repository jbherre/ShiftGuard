// Property-based tests of what reads untrusted input: whatever arrives, it answers or refuses it, and never
// fails in another way.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config/parse.js';
import { compareVersions } from '../src/fixes/versions.js';
import {
  governanceConfigSchema,
  parseRequestPath,
  requestFileSchema,
  requestPath,
} from '../src/governance/registry.js';
import { SarifValidationError, normalizeSarif } from '../src/sarif/normalize.js';
import { normalizeArtifactPath } from '../src/sarif/paths.js';

const RUNS = { numRuns: 1000 };

/** Text with the pieces that matter to a path, which plain random text almost never has. */
const pathLike = fc
  .array(
    fc.oneof(
      fc.constantFrom('..', '.', '/', '\\', '%2e%2e', '%2F', '%5c', '%00', '%', 'file:', 'C:', 'a'),
      fc.string({ maxLength: 6 }),
    ),
    { maxLength: 10 },
  )
  .map((parts) => parts.join(''));

describe('paths of a SARIF file', () => {
  it('never leave the repository', async () => {
    await fc.assert(
      fc.property(pathLike, fc.option(pathLike, { nil: undefined }), (uri, base) => {
        const path = normalizeArtifactPath(uri, 'ROOT', { ROOT: { uri: base } });
        if (path === undefined) return;
        expect(path).not.toBe('');
        expect(path).not.toMatch(/^\/|^[a-z]:\/|\\|\0/i);
        expect(path.split('/')).not.toContain('..');
      }),
      RUNS,
    );
  });
});

describe('a SARIF file', () => {
  const location = fc.record({
    physicalLocation: fc.record({
      artifactLocation: fc.record({ uri: pathLike }),
      region: fc.record({ startLine: fc.oneof(fc.integer(), fc.double(), fc.string()) }),
    }),
  });
  const result = fc.record(
    {
      ruleId: fc.string(),
      level: fc.oneof(fc.constantFrom('error', 'warning', 'note', 'none'), fc.string()),
      message: fc.oneof(fc.record({ text: fc.string() }), fc.anything()),
      locations: fc.oneof(fc.array(location, { maxLength: 2 }), fc.anything()),
    },
    { requiredKeys: [] },
  );
  const log = fc.record({
    version: fc.constant('2.1.0'),
    runs: fc.array(
      fc.record({
        tool: fc.record({ driver: fc.record({ name: fc.constantFrom('Trivy', 'checkov', '') }) }),
        results: fc.array(result, { maxLength: 4 }),
      }),
      { maxLength: 2 },
    ),
  });

  it('is read or refused, whatever it has inside', async () => {
    await fc.assert(
      fc.property(fc.oneof(log, fc.anything(), fc.jsonValue()), (input) => {
        try {
          normalizeSarif(input);
        } catch (error) {
          expect(error).toBeInstanceOf(SarifValidationError);
        }
      }),
      RUNS,
    );
  });
});

describe('shiftguard.yml', () => {
  const yamlLike = fc
    .array(
      fc.oneof(
        fc.constantFrom(
          ...[
            'version: 1\n',
            'exceptions:\n',
            '  - id: x\n',
            '&a ',
            '*a',
            '!!js/function ',
            '<<: ',
          ],
          ...['{', '}', '[', ']', '---\n', '|\n', '"', '\t', 'failOnSeverity: ', '__proto__: '],
        ),
        fc.string({ maxLength: 8 }),
      ),
      { maxLength: 12 },
    )
    .map((parts) => parts.join(''));

  it('gives a valid configuration or says what is wrong', async () => {
    await fc.assert(
      fc.property(fc.oneof(yamlLike, fc.string(), fc.json()), (text) => {
        const parsed = parseConfig(text);
        if (!parsed.ok) expect(parsed.errors.length).toBeGreaterThan(0);
      }),
      RUNS,
    );
  });
});

describe('the registry of exceptions', () => {
  it('refuses files that are not a request, without failing', async () => {
    await fc.assert(
      fc.property(fc.anything(), (input) => {
        expect(requestFileSchema.safeParse(input).success).toBe(false);
        expect(governanceConfigSchema.safeParse(input).success).toBe(false);
      }),
      RUNS,
    );
  });

  it('only understands the paths that it writes', async () => {
    await fc.assert(
      fc.property(pathLike, (path) => {
        const parsed = parseRequestPath(path);
        if (parsed !== undefined) expect(requestPath(parsed)).toBe(path);
      }),
      RUNS,
    );
  });
});

describe('the order of versions', () => {
  const version = fc
    .array(fc.oneof(fc.nat({ max: 30 }), fc.constantFrom('rc', 'beta', 'p', 'post')), {
      minLength: 1,
      maxLength: 5,
    })
    .map((parts) => parts.join('.'));

  it('is the same in both directions', async () => {
    await fc.assert(
      fc.property(version, version, (a, b) => {
        expect(Math.sign(compareVersions(a, b))).toBe(-Math.sign(compareVersions(b, a)) + 0);
        expect(compareVersions(a, a)).toBe(0);
      }),
      RUNS,
    );
  });
});
