import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'tasks/*/test/**/*.test.ts', 'ui/test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'packages/core/src/**/*.ts',
        'tasks/shiftguard/src/**/*.ts',
        // React views are checked in the browser harness; their logic lives in shared/.
        'ui/src/shared/**/*.ts',
      ],
      // index.ts only wires azure-pipelines-task-lib; covered by the end-to-end pipeline run.
      exclude: ['packages/core/src/index.ts', 'tasks/shiftguard/src/index.ts'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 90,
        statements: 90,
      },
    },
  },
});
