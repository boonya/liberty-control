import {license} from './license';

const fs: {
  readFileSync(path: string, encoding: 'utf8'): string;
} = require('node:fs');

test('offline About screen carries the repository license verbatim', () => {
  expect(license).toBe(fs.readFileSync('LICENSE', 'utf8'));
});
