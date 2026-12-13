import React from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import {batteryFraction} from '@/shared/battery';
import type {Battery} from '@/shared/liberty-control-bridge';

const caseIcon = require('../icons/case.png');
const parts = [
  {kind: 'left', badge: 'L', label: 'Лівий навушник'},
  {kind: 'right', badge: 'R', label: 'Правий навушник'},
  {kind: 'case', badge: null, label: 'Кейс'},
] as const;

export function BatteryLevels({levels}: {levels?: Battery}) {
  return (
    <View style={styles.row}>
      {parts.map(({kind, badge, label}) => {
        const reading = levels?.[kind];
        const fraction = batteryFraction(reading);
        const percent = fraction === null ? null : Math.round(fraction * 100);
        const approximate =
          reading?.scale === 'steps' &&
          percent !== null &&
          percent > 0 &&
          percent < 100;
        const value =
          percent === null ? '—' : `${approximate ? '≈' : ''}${percent}%`;
        return (
          <View
            key={kind}
            style={styles.column}
            accessible
            accessibilityLabel={`${label}: ${percent === null ? 'заряд невідомий' : `${approximate ? 'приблизно ' : ''}${percent}%`}`}
          >
            <View style={styles.reading}>
              {badge ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeLabel}>{badge}</Text>
                </View>
              ) : (
                <Image source={caseIcon} style={styles.icon} />
              )}
              <Text style={styles.value}>{value}</Text>
            </View>
            <View style={[styles.track, kind === 'case' && styles.caseTrack]}>
              <View
                style={[styles.fill, {width: `${(fraction ?? 0) * 100}%`}]}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', gap: 12},
  column: {flex: 1, gap: 8},
  reading: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 6,
  },
  badge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeLabel: {color: '#166534', fontSize: 13, fontWeight: '700'},
  icon: {width: 24, height: 24, tintColor: '#166534'},
  value: {color: '#0f172a', fontSize: 15, fontWeight: '600'},
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#dcece1',
    overflow: 'hidden',
  },
  caseTrack: {
    borderWidth: 1,
    borderColor: '#15803d',
    backgroundColor: 'transparent',
  },
  fill: {height: '100%', backgroundColor: '#15803d'},
});
