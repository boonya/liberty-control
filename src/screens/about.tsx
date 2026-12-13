import React from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import {TitleBar} from '@/components/title-bar';
import {appName, appVersion} from '@/shared/app-info';
import {license} from '@/shared/license';

const logo = require('../icons/logo.png');

export function About({onBack}: {onBack: () => void}) {
  return (
    <>
      <TitleBar title="Інформація" onAction={onBack} />
      <View style={styles.brand}>
        <Image
          source={logo}
          accessible
          accessibilityRole="image"
          accessibilityLabel={`Логотип ${appName}`}
          style={styles.logo}
        />
        <Text style={styles.version}>Версія {appVersion}</Text>
      </View>
      <View style={styles.details}>
        <Text selectable style={styles.copy}>
          {license.trimEnd()}
        </Text>
        <Text style={styles.copy}>
          Графіка: іконки Lucide (ISC, окремі іконки Feather — MIT); іконки
          режимів і кейса з OpenSCQ30 PR #5 (MIT, використано з дозволу автора).
        </Text>
      </View>
    </>
  );
}
const styles = StyleSheet.create({
  brand: {alignItems: 'center'},
  logo: {width: 96, height: 96, resizeMode: 'contain'},
  version: {fontSize: 16, color: '#0f172a'},
  details: {marginTop: 24, gap: 12},
  copy: {fontSize: 14, color: '#334155'},
});
