import type {BatteryReading} from './liberty-control-bridge';

export function batteryFraction(reading: BatteryReading | null | undefined) {
  if (!reading) return null;
  const max = reading.scale === 'steps' ? reading.max : 100;
  if (!Number.isFinite(reading.value) || !Number.isFinite(max) || max <= 0) {
    return null;
  }
  return Math.min(1, Math.max(0, reading.value / max));
}
