import React from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';

const backIcon = require('../icons/chevron-left.png');

export function TitleBar({
  title,
  onAction,
  icon = backIcon,
  actionLabel = 'Назад',
}: {
  title: string;
  onAction?: () => void;
  icon?: number;
  actionLabel?: string;
}) {
  return (
    <View style={styles.row}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {onAction && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onAction}
          style={styles.button}
        >
          <Image source={icon} style={styles.icon} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: {flex: 1, color: '#0f172a', fontSize: 26, fontWeight: '700'},
  button: {
    width: 48,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  icon: {width: 24, height: 24, tintColor: '#0f172a'},
});
