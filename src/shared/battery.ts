import type {Battery, BatteryReading} from './liberty-control-bridge';

export function batteryFraction(reading: BatteryReading | null | undefined) {
  if (!reading) return null;
  const max = reading.scale === 'steps' ? reading.max : 100;
  if (!Number.isFinite(reading.value) || !Number.isFinite(max) || max <= 0) {
    return null;
  }
  return Math.min(1, Math.max(0, reading.value / max));
}

const parts = [
  {kind: 'left', badge: 'L', uk: 'Лівий навушник', en: 'Left earbud'},
  {kind: 'right', badge: 'R', uk: 'Правий навушник', en: 'Right earbud'},
  {kind: 'case', badge: null, uk: 'Кейс', en: 'Case'},
] as const;

export function batteryLevels(
  levels: Battery | undefined,
  language: 'uk' | 'en' = 'uk',
) {
  return parts.map((part) => {
    const reading = levels?.[part.kind];
    const fraction = batteryFraction(reading);
    const percent = fraction === null ? null : Math.round(fraction * 100);
    const approximate =
      reading?.scale === 'steps' &&
      percent !== null &&
      percent > 0 &&
      percent < 100;
    const unknown = language === 'uk' ? 'заряд невідомий' : 'charge unknown';
    const approximately = language === 'uk' ? 'приблизно ' : 'approximately ';
    return {
      kind: part.kind,
      badge: part.badge,
      fraction,
      value: percent === null ? '—' : `${approximate ? '≈' : ''}${percent}%`,
      label: `${part[language]}: ${percent === null ? unknown : `${approximate ? approximately : ''}${percent}%`}`,
    };
  });
}
