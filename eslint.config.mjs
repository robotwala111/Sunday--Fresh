import js from '@eslint/js';
import ts from 'typescript-eslint';
import globals from 'globals';
import hooks from 'eslint-plugin-react-hooks';
import refresh from 'eslint-plugin-react-refresh';
export default ts.config(
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'coverage/**',
      'supabase/functions/**',
      'frontend/src/types/database.generated.ts',
    ],
  },
  {
    files: [
      'frontend/src/**/*.{ts,tsx}',
      'shared/**/*.ts',
      'scripts/**/*.ts',
      'tests/freshclub/**/*.ts',
      '*config.mts',
    ],
    extends: [js.configs.recommended, ...ts.configs.recommended],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ['frontend/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': hooks, 'react-refresh': refresh },
    rules: {
      ...hooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
);
