import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/test/**/*.test.ts',
      'tasks/*/test/**/*.test.ts',
      'services/*/test/**/*.test.ts',
      'ui/test/**/*.test.{ts,tsx}',
      'packages/*/test/**/*.test.tsx',
      'portal/test/**/*.test.{ts,tsx}',
      'governance/test/**/*.test.{ts,tsx}',
    ],
    coverage: {
      provider: 'v8',
      include: [
        'packages/core/src/**/*.ts',
        'tasks/shiftguard/src/**/*.ts',
        'packages/updater/src/**/*.ts',
        'services/*/src/**/*.ts',
        'ui/src/shared/**/*.ts',
        // Views are checked in a real browser (portal/e2e); this is the logic they draw.
        'packages/design/src/*.ts',
        'packages/design/src/components/**/*.tsx',
        'portal/src/*.ts',
        'governance/src/*.ts',
        'governance/src/ui/*.tsx',
      ],
      // index.ts only wires azure-pipelines-task-lib; covered by the end-to-end pipeline run.
      // cli.ts files only wire I/O (GitHub API, downloads, cosign); exercised by real runs.
      exclude: [
        'packages/core/src/index.ts',
        'tasks/shiftguard/src/index.ts',
        'packages/updater/src/cli.ts',
        // handler.ts only wires the AWS SDK clients; exercised by the deployed Lambda.
        'services/*/src/handler.ts',
        'services/registry/src/{s3,republish}.ts',
        // The fake that the tests and the local page use: it does not ship.
        'governance/src/{memory,sample}.ts',
        // Animations need a real layout engine: checked in portal/e2e.
        'packages/design/src/motion.ts',
      ],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 90,
        statements: 90,
      },
    },
  },
});
