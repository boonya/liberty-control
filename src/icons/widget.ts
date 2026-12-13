import type {AmbientMode} from '@/shared/liberty-control-bridge';

// Paths from the adjacent Lucide SVGs. See docs/widget-artwork.md.
const modePaths: Record<AmbientMode, readonly string[]> = {
  anc: [
    'M10 3v18',
    'M14 8v6.35',
    'm17 17 5 5',
    'M18 5v8.1',
    'M2 10v3',
    'M22 10v3',
    'm22 17-5 5',
    'M6 6v11',
  ],
  normal: [
    'M18 3a4 4 90 0 0-4 4v12a2 2 90 0 0 4 0v-8a5 5 90 0 0 3.75-1.693 1 1 90 0 0 .25-.661V5.354a1 1 90 0 0-.25-.661A5 5 90 0 0 18 3',
    'M6 3a4 4 0 0 1 4 4v12a2 2 0 0 1-4 0v-8a5 5 0 0 1-3.75-1.693A1 1 0 0 1 2 8.646V5.354a1 1 0 0 1 .25-.661A5 5 0 0 1 6 3',
  ],
  transparency: [
    'M6 8.5a6.5 6.5 0 1 1 13 0c0 6-6 6-6 10a3.5 3.5 0 1 1-7 0',
    'M15 8.5a2.5 2.5 0 0 0-5 0v1a2 2 0 1 1 0 4',
  ],
};

const casePaths = [
  'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z',
  'm3.3 7 8.7 5 8.7-5',
  'M12 22V12',
];

function glyph(paths: readonly string[], size: number, color: string) {
  const body = paths.map((path) => `<path d="${path}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24"><g fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;
}

export function modeGlyph(mode: AmbientMode, color: string, size: number) {
  return glyph(modePaths[mode], size, color);
}

export function caseGlyph(size: number, color: string) {
  return glyph(casePaths, size, color);
}
