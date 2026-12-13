import React from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {BatteryLevels} from '@/components/battery-levels';
import {SoundModes} from '@/components/sound-modes';
import type {
  LibertyControlBridge,
  Snapshot,
} from '@/shared/liberty-control-bridge';

const listIcon = require('../icons/list.png');

export function Headphones({
  name,
  snapshot,
  modeBridge,
  busy,
  multipointAvailable,
  onList,
  onMultipoint,
}: {
  name: string;
  snapshot: Snapshot;
  modeBridge?: Pick<LibertyControlBridge, 'tryAmbient' | 'refreshAmbient'>;
  busy: boolean;
  multipointAvailable: boolean;
  onList: () => void;
  onMultipoint: () => void;
}) {
  return (
    <>
      <View style={styles.header}>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          ellipsizeMode="tail"
          style={styles.title}
        >
          {name}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Вибрати навушники"
          onPress={onList}
          style={styles.iconButton}
        >
          <Image source={listIcon} style={styles.icon} />
        </Pressable>
      </View>
      <BatteryLevels levels={snapshot.battery?.value} />
      <SoundModes
        key={`${snapshot.ownerEpoch}:${snapshot.generation}`}
        snapshot={snapshot}
        run={modeBridge?.tryAmbient}
        refresh={modeBridge?.refreshAmbient}
        disabled={busy}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Multipoint"
        accessibilityState={{disabled: !multipointAvailable}}
        disabled={!multipointAvailable}
        onPress={onMultipoint}
        style={[styles.multipoint, !multipointAvailable && styles.disabled]}
      >
        <Text style={styles.label}>Multipoint</Text>
        <Text importantForAccessibility="no" style={styles.label}>
          {'>'}
        </Text>
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  header: {flexDirection: 'row', alignItems: 'center', gap: 12},
  title: {flex: 1, color: '#0f172a', fontSize: 26, fontWeight: '700'},
  iconButton: {
    width: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {width: 24, height: 24, tintColor: '#0f172a'},
  multipoint: {
    minHeight: 48,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: {color: '#0f172a', fontSize: 16, fontWeight: '600'},
  disabled: {opacity: 0.45},
});
