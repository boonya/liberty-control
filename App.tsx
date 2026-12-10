import React, { useEffect, useState } from 'react';
import {
  BackHandler,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

type Screen = 'home' | 'picker';

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      android_ripple={{ color: '#4338ca' }}
      style={styles.button}
    >
      <Text style={styles.buttonLabel}>{label}</Text>
    </Pressable>
  );
}

function Screens() {
  const [screen, setScreen] = useState<Screen>('home');

  useEffect(() => {
    if (screen !== 'picker') {
      return;
    }
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        setScreen('home');
        return true;
      },
    );
    return () => subscription.remove();
  }, [screen]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.content}>
        {screen === 'home' ? (
          <>
            <Text accessibilityRole="header" style={styles.title}>
              Навушники не вибрано
            </Text>
            <Action
              label="Вибрати навушники"
              onPress={() => setScreen('picker')}
            />
          </>
        ) : (
          <>
            <Text accessibilityRole="header" style={styles.title}>
              Вибір навушників
            </Text>
            <Action label="Назад" onPress={() => setScreen('home')} />
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <Screens />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 24,
  },
  title: {
    color: '#0f172a',
    fontSize: 26,
    fontWeight: '700',
    textAlign: 'center',
  },
  button: {
    minHeight: 48,
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: '#3730a3',
    overflow: 'hidden',
  },
  buttonLabel: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
});
