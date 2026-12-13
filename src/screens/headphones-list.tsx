import React from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {DeviceRow} from '@/components/device-row';
import {TitleBar} from '@/components/title-bar';
import type {Candidate, CandidateId} from '@/shared/liberty-control-bridge';
import {appName} from '@/shared/app-info';

const info = require('../icons/info.png');
const plus = require('../icons/plus.png');

export function HeadphonesList({
  devices,
  activeId,
  disabled,
  status,
  onDevice,
  onDisconnect,
  onAdd,
  onAbout,
}: {
  devices: Candidate[];
  activeId?: CandidateId | null;
  disabled: boolean;
  status?: string;
  onDevice: (device: Candidate) => void;
  onDisconnect: (device: Candidate) => void;
  onAdd: () => void;
  onAbout: () => void;
}) {
  return (
    <>
      <TitleBar
        title={appName}
        icon={info}
        actionLabel="Інформація"
        onAction={onAbout}
      />
      <View>
        {status ? (
          <Text style={styles.status} accessibilityLiveRegion="polite">
            {status}
          </Text>
        ) : (
          devices.length === 0 && (
            <Text style={styles.status}>
              Немає доданих навушників. Натисніть «+», щоб додати.
            </Text>
          )
        )}
        {devices.map((device) => (
          <DeviceRow
            key={device.id}
            device={device}
            active={device.id === activeId}
            disabled={disabled}
            onPress={() => onDevice(device)}
            onDisconnect={
              device.id === activeId ? () => onDisconnect(device) : undefined
            }
          />
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Додати навушники"
          accessibilityState={{disabled}}
          disabled={disabled}
          onPress={onAdd}
          android_ripple={{color: '#cdebd3'}}
          style={styles.add}
        >
          <Image source={plus} style={styles.icon} />
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  status: {fontSize: 14, color: '#334155', marginBottom: 8},
  add: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#cbd5e1',
  },
  icon: {width: 24, height: 24, tintColor: '#166534'},
});
