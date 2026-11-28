import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-properties': [
        'error',
        {
          object: 'Element',
          property: 'innerHTML',
          message: 'Do not use innerHTML; render safely through React.',
        },
        {
          object: 'Element',
          property: 'outerHTML',
          message: 'Do not use outerHTML; render safely through React.',
        },
        {
          object: 'Element',
          property: 'insertAdjacentHTML',
          message: 'Do not use insertAdjacentHTML; render safely through React.',
        },
      ],
    },
  },
])
