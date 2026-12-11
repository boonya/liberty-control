module.exports = {
  preset: '@react-native/jest-preset',
  roots: ['<rootDir>/src'],
  haste: {
    defaultPlatform: 'android',
    platforms: ['android', 'ios', 'native'],
  },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|react-native-safe-area-context|@react-native(-community)?)/)',
  ],
  modulePathIgnorePatterns: ['<rootDir>/.tooling/'],
  cacheDirectory: '<rootDir>/.tooling/jest-cache',
};
