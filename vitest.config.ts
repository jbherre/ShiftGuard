import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/test/**/*.test.ts',
      'tasks/*/test/**/*.test.ts',
      'services/*/test/**/*.test.ts',
      'ui/test/**/*.test.ts',
    ],
    coverage: {
      provider: 'v8',
      include: [
        'packages/core/src/**/*.ts',
        'tasks/shiftguard/src/**/*.ts',
        'packages/updater/src/**/*.ts',
        'services/*/src/**/*.ts',
        // React views are checked in the browser harness; their logic lives in shared/.
        'ui/src/shared/**/*.ts',
      ],
      // index.ts only wires azure-pipelines-task-lib; covered by the end-to-end pipeline run.
      // cli.ts files only wire I/O (GitHub API, downloads, cosign); exercised by real runs.
      exclude: [
        'packages/core/src/index.ts',
        'tasks/shiftguard/src/index.ts',
        'packages/updater/src/cli.ts',
        // handler.ts only wires the AWS SDK clients; exercised by the deployed Lambda.
        'services/*/src/handler.ts',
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
