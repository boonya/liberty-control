import React from 'react';
import {Pressable, StyleSheet, Text} from 'react-native';

export function Action({
  label,
  onPress,
  disabled = false,
  selected,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{disabled, selected}}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{color: '#15803d'}}
      style={[styles.button, disabled && styles.buttonDisabled]}
    >
      <Text style={styles.buttonLabel}>{label}</Text>
    </Pressable>
  );
}

export function Reading({label, value}: {label: string; value: string}) {
  return <Text style={styles.text}>{`${label}: ${value}`}</Text>;
}

const styles = StyleSheet.create({
  text: {
    color: '#0f172a',
    fontSize: 16,
    textAlign: 'center',
  },
  button: {
    minHeight: 48,
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: '#16a34a',
    overflow: 'hidden',
  },
  buttonDisabled: {
    backgroundColor: '#475569',
  },
  buttonLabel: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
});
