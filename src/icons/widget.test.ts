import {caseGlyph, modeGlyph} from './widget';

const fs: {
  readFileSync(path: string, encoding: 'utf8'): string;
} = require('node:fs');
const paths = (svg: string) =>
  [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);

test.each([
  ['audio-lines-x', modeGlyph('anc', '#000000', 64)],
  ['earbuds', modeGlyph('normal', '#000000', 64)],
  ['ear', modeGlyph('transparency', '#000000', 64)],
  ['box', caseGlyph(24, '#166534')],
])(
  'widget uses the same Lucide %s geometry as the app asset',
  (name, widgetSvg) => {
    const source = fs.readFileSync(`src/icons/${name}.svg`, 'utf8');
    expect(paths(source).length).toBeGreaterThan(0);
    expect(paths(widgetSvg)).toEqual(paths(source));
  },
);
