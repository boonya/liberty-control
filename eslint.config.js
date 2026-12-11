const reactNativeFlatConfig = require('@react-native/eslint-config/flat');

module.exports = [
  ...reactNativeFlatConfig,
  {
    ignores: ['android/**', '.tooling/**'],
  },
];
