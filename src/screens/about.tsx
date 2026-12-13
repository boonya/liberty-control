import React, {useState} from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {TitleBar} from '@/components/title-bar';
import {appName, appVersion} from '@/shared/app-info';
import {iconLicenses, license} from '@/shared/license';

const logo = require('../icons/logo.png');

export function About({onBack}: {onBack: () => void}) {
  const [showIconLicenses, setShowIconLicenses] = useState(false);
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
        <Pressable
          accessibilityRole="button"
          accessibilityState={{expanded: showIconLicenses}}
          onPress={() => setShowIconLicenses(!showIconLicenses)}
          style={styles.licenseButton}
        >
          <Text style={styles.licenseLabel}>Ліцензії іконок</Text>
        </Pressable>
        {showIconLicenses && (
          <Text selectable style={styles.copy}>
            {iconLicenses}
          </Text>
        )}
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
  licenseButton: {minHeight: 48, justifyContent: 'center'},
  licenseLabel: {fontSize: 14, fontWeight: '600', color: '#166534'},
});
