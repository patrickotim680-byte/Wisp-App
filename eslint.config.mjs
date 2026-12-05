// Flat ESLint config (ESLint 9+). .mjs so it always parses as a module,
// independent of package.json's "type".
//
// Wisp ships as unbundled ES modules loaded straight by the browser
// (js/*.js, api/config.js) and a small set of Node-run test scripts
// (tests/**). Those run in different globals, so they get different
// environments here instead of one config trying to cover both.
//
// Scope is deliberately narrow: catch real bugs (undefined variables,
// unreachable code, broken switch fallthrough, accidental globals) without
// relitigating this codebase's existing style. Formatting is Prettier's job
// (`npm run format`), not ESLint's.
import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    // supabase/functions/**/*.ts are Deno + TypeScript; linting them needs
    // typescript-eslint and Deno globals, deliberately left for a follow-up
    // pass rather than half-configured here.
    ignores: ['node_modules/**', 'tests/calls/shots/**', '**/*.min.js', 'supabase/functions/**/*.ts'],
  },
  js.configs.recommended,

  // Browser app code, loaded via <script type="module">.
  {
    files: ['js/**/*.js', '*.js'],
    ignores: ['eslint.config.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.serviceworker },
    },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-constant-condition': ['error', { checkLoops: false }],
    },
  },

  // Vercel serverless function(s).
  {
    files: ['api/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },

  // Node-run tests and tooling. run.js is Node (require/__dirname) but also
  // *authors* browser-context callbacks for Playwright's page.evaluate, so
  // it legitimately references window/document too.
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'no-unused-vars': ['warn', { args: 'none' }],
    },
  },

  // Browser-side test fixtures served to the Playwright harness
  // (tests/calls/dbstub.js, notifystub.js): real ES modules, run in-page.
  // Listed after the general tests/**/*.js block above so its sourceType
  // override (module, not commonjs) wins — later entries take precedence
  // in ESLint's flat config.
  {
    files: ['tests/calls/dbstub.js', 'tests/calls/notifystub.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser },
    },
  },
  {
    files: ['tests/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
];
