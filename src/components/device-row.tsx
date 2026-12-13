import React from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import type {Candidate} from '@/shared/liberty-control-bridge';

const earbuds = require('../icons/earbuds.png');

export function DeviceRow({
  device,
  active = false,
  disabled,
  onPress,
  onDisconnect,
}: {
  device: Candidate;
  active?: boolean;
  disabled: boolean;
  onPress: () => void;
  onDisconnect?: () => void;
}) {
  const address = device.displayAddress ?? 'MAC невідомий';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${device.label}, ${address}${active ? ', підключено' : ''}`}
      accessibilityState={{selected: active, disabled}}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onDisconnect}
      accessibilityActions={
        onDisconnect && !disabled
          ? [{name: 'longpress', label: 'Відключити керування'}]
          : undefined
      }
      onAccessibilityAction={
        onDisconnect && !disabled
          ? ({nativeEvent}) => {
              if (nativeEvent.actionName === 'longpress') onDisconnect();
            }
          : undefined
      }
      android_ripple={{color: '#cdebd3'}}
      style={[styles.row, active && styles.active]}
    >
      <Image source={earbuds} style={styles.icon} />
      <View style={styles.labels}>
        <Text style={styles.primary} numberOfLines={1}>
          {device.label}
        </Text>
        <Text style={styles.secondary}>{address}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  active: {backgroundColor: '#dcfce7'},
  icon: {width: 24, height: 24, tintColor: '#166534'},
  labels: {flex: 1},
  primary: {fontSize: 16, color: '#0f172a'},
  secondary: {fontSize: 14, color: '#475569'},
});
