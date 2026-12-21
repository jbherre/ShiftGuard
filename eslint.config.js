// @ts-check
import js from '@eslint/js';
import security from 'eslint-plugin-security';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '.out/**',
      'demo/**',
      // Intentionally insecure samples for the Opengrep rule tests (line-annotated).
      'tasks/shiftguard/test/rules/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  security.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: {
          allowDefaultProject: ['*.js', '*.ts', 'tasks/shiftguard/build.mjs'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Code-injection sinks are never allowed in ShiftGuard.
      'no-eval': 'error',
      'no-implied-eval': 'off',
      '@typescript-eslint/no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      // Untrusted input (SARIF, YAML) must be narrowed, never trusted as `any`.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
      // Noisy in TypeScript: keys are constrained by union types at compile time.
      // Untrusted keys are validated with type guards / zod before indexing.
      'security/detect-object-injection': 'off',
      // Flags every computed path. File paths here come from agent directories plus fixed
      // names; the only user-provided path (configFile) is validated to stay in the repo.
      'security/detect-non-literal-fs-filename': 'off',
    },
  },
  {
    files: ['**/test/**/*.ts'],
    rules: {
      // vitest mocks are asserted as properties (expect(fn).toHaveBeenCalled()).
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
);
