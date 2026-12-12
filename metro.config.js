const path = require('node:path');
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

const defaults = getDefaultConfig(__dirname);

module.exports = mergeConfig(defaults, {
  resolver: {
    extraNodeModules: {
      '@': path.resolve(__dirname, 'src'),
    },
    blockList: [
      ...[].concat(defaults.resolver.blockList ?? []),
      /[/\\]\.tooling[/\\].*/,
    ],
  },
  useWatchman: false,
});
