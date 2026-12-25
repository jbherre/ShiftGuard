// @ts-check
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import security from 'eslint-plugin-security';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-demo/**',
      '**/dist-tools/**',
      '**/coverage/**',
      '**/test-results/**',
      '.out/**',
      'demo/**',
      // Approved prototype, kept as reference: not shipped.
      'design/**',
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
    files: [
      'ui/**/*.{ts,tsx}',
      'portal/**/*.{ts,tsx}',
      'packages/design/**/*.{ts,tsx}',
      'governance/**/*.{ts,tsx}',
    ],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // React escapes texts; this is the way around it, and reports are untrusted.
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'Reports are untrusted input: render them as text.',
        },
        {
          selector: 'AssignmentExpression[left.property.name=/^(inner|outer)HTML$/]',
          message: 'Reports are untrusted input: use textContent.',
        },
      ],
    },
  },
  {
    files: ['portal/public/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['**/test/**/*.ts', '**/test/**/*.tsx'],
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
