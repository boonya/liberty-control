import type {
  AmbientMode,
  BatteryReading,
} from '@/shared/liberty-control-bridge';

// Mode and case artwork: OpenSCQ30 PR #5. Bud paths: the Lucide launcher icon.
// See docs/widget-artwork.md for the notices for both sources.
const modePaths: Record<AmbientMode, readonly string[]> = {
  anc: ['M2,14h3l3,-4 3,8', 'M13,12l3,-7 3,14 2,-5h5', 'M5,23L24,4'],
  normal: [
    'M4,16v-3a10,10 0,0 1,20 0v3',
    'M6,14h1a2.5,2.5 0,0 1,2.5 2.5v4a2.5,2.5 0,0 1,-2.5 2.5H6a2.5,2.5 0,0 1,-2.5 -2.5v-4A2.5,2.5 0,0 1,6 14Z',
    'M21,14h1a2.5,2.5 0,0 1,2.5 2.5v4a2.5,2.5 0,0 1,-2.5 2.5H21a2.5,2.5 0,0 1,-2.5 -2.5v-4A2.5,2.5 0,0 1,21 14Z',
  ],
  transparency: [
    'M16,19c-2,0 -3.2,1.2 -3.6,3.1a3,3 0,0 1,-3 2.3C7,24.4 6,23 6,20.5v-2.6C6,15.9 3.7,14.8 3.7,11 3.7,6.7 6.7,3.4 11,3.4c3.9,0 6.7,2.9 6.7,6.7 0,3.4 -2.1,3.9 -3.2,6.2',
    'M7.5,11a3.7,3.7 0,0 1,7.4 0M21,7a6.7,6.7 0,0 1,0 8m3,-10a10,10 0,0 1,0 12',
  ],
};

export function modeGlyph(mode: AmbientMode, color: string) {
  const paths = modePaths[mode].map((path) => `<path d="${path}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 28 28"><g fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
}

const batteryPaths = {
  left: 'M6 3a4 4 0 0 1 4 4v12a2 2 0 0 1-4 0v-8a5 5 0 0 1-3.75-1.693A1 1 0 0 1 2 8.646V5.354a1 1 0 0 1 .25-.661A5 5 0 0 1 6 3',
  right:
    'M18 3a4 4 0 0 0-4 4v12a2 2 0 0 0 4 0v-8a5 5 0 0 0 3.75-1.693 1 1 0 0 0 .25-.661V5.354a1 1 0 0 0-.25-.661A5 5 0 0 0 18 3',
  case: 'M14,4 H36 Q46,4 46,14 V25 Q46,35 36,35 H14 Q4,35 4,25 V14 Q4,4 14,4 Z',
} as const;
export type BatteryKind = keyof typeof batteryPaths;

export function batteryFraction(reading: BatteryReading | null | undefined) {
  if (!reading) return null;
  const max = reading.scale === 'steps' ? reading.max : 100;
  if (!Number.isFinite(reading.value) || !Number.isFinite(max) || max <= 0) {
    return null;
  }
  return Math.min(1, Math.max(0, reading.value / max));
}

export function batteryGlyph(kind: BatteryKind, fraction: number | null) {
  const isCase = kind === 'case';
  const viewBox = isCase ? '0 0 50 38' : '0 0 24 24';
  const translation = kind === 'left' ? 6 : kind === 'right' ? -6 : 0;
  const top = isCase ? 4 : 3;
  const bottom = isCase ? 35 : 21;
  const fillHeight = (bottom - top) * (fraction ?? 0);
  const path = `<path d="${batteryPaths[kind]}"/>`;
  const fill =
    fillHeight > 0
      ? `<defs><clipPath id="level" clipPathUnits="userSpaceOnUse"><rect x="0" y="${bottom - fillHeight}" width="${isCase ? 50 : 24}" height="${fillHeight}"/></clipPath></defs><g fill="#4ade80" clip-path="url(#level)">${path}</g>`
      : '';
  const dash =
    fraction === null ? ` stroke-dasharray="${isCase ? '3 3' : '2 2'}"` : '';
  const detail = isCase ? '<path d="M4 14H46 M23 24H27"/>' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="${viewBox}"><g transform="translate(${translation} 0)">${fill}<g fill="none" stroke="#dcfce7" stroke-width="${isCase ? 2.6 : 1.6}" stroke-linecap="round" stroke-linejoin="round"${dash}>${path}</g><g fill="none" stroke="#dcfce7" stroke-width="2.6" stroke-linecap="round">${detail}</g></g></svg>`;
}
