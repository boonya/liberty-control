const reactNativeFlatConfig = require('@react-native/eslint-config/flat');
// eslint-plugin-unicorn is ESM-only; Node >=22 can require() it.
const unicornPlugin = require('eslint-plugin-unicorn').default;

module.exports = [
  ...reactNativeFlatConfig,
  {
    ignores: ['android/**', '.tooling/**'],
  },
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    plugins: {
      unicorn: unicornPlugin,
    },
    rules: {
      'unicorn/filename-case': [
        'error',
        {case: 'kebabCase', ignore: ['^_']},
      ],
      'no-alert': 'error',
      'no-console': 'error',
      'no-debugger': 'error',
      'no-warning-comments': [
        'warn',
        {terms: ['todo', 'fixme'], location: 'anywhere'},
      ],
    },
  },
  {
    // The @typescript-eslint plugin is registered for these files by the
    // React Native flat config's TypeScript block.
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
];
