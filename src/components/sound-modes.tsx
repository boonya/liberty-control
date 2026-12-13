import React, {useEffect, useRef, useState} from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import type {
  AmbientMode,
  LibertyControlBridge,
  Snapshot,
} from '@/shared/liberty-control-bridge';

const modes = [
  {
    id: 'anc',
    label: 'Шумозаглушення',
    icon: require('../icons/audio-lines-x.png'),
  },
  {id: 'normal', label: 'Звичайний', icon: require('../icons/earbuds.png')},
  {
    id: 'transparency',
    label: 'Прозорість',
    icon: require('../icons/ear.png'),
  },
] as const;

export function SoundModes({
  snapshot,
  run,
  refresh,
  disabled,
}: {
  snapshot: Snapshot;
  run?: LibertyControlBridge['tryAmbient'];
  refresh?: LibertyControlBridge['refreshAmbient'];
  disabled: boolean;
}) {
  const busy = useRef(false);
  const mounted = useRef(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const active = snapshot.ambient?.value;
  const locked =
    !run ||
    disabled ||
    pending ||
    snapshot.modeIoBusy ||
    !!snapshot.awaitingMode;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (active) setNotice('');
  }, [active]);

  async function select(target: AmbientMode) {
    if (!run || locked || busy.current || active === target) return;
    const {ownerEpoch, generation} = snapshot;
    busy.current = true;
    setPending(true);
    setNotice('');
    try {
      const outcome = await run(target, ownerEpoch, generation);
      if (!mounted.current) return;
      if (outcome === 'stale') {
        if (refresh) await refresh(ownerEpoch, generation).catch(() => false);
        if (mounted.current)
          setNotice('Стан застарів. Натисніть режим ще раз.');
      } else if (outcome === 'blocked' || outcome === 'unsupported') {
        setNotice('Зміна режиму недоступна.');
      } else if (outcome === 'unknown') {
        setNotice('Результат невідомий. Звірте режим у Soundcore.');
      }
    } catch {
      if (mounted.current)
        setNotice('Результат невідомий. Звірте режим у Soundcore.');
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }

  const message =
    notice ||
    (snapshot.awaitingMode || pending ? 'Очікуємо підтвердження режиму…' : '');
  return (
    <View>
      <View style={styles.row}>
        {modes.map(({id, label, icon}) => {
          const selected = id === active;
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{selected, disabled: !!locked || selected}}
              disabled={!!locked || selected}
              onPress={() => select(id)}
              style={[
                styles.button,
                selected && styles.active,
                !!locked && !selected && styles.disabled,
              ]}
            >
              <Image
                source={icon}
                style={[styles.icon, selected && styles.activeIcon]}
              />
            </Pressable>
          );
        })}
      </View>
      {message !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.notice}>
          {message}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', gap: 8},
  button: {
    flex: 1,
    minHeight: 48,
    borderRadius: 10,
    backgroundColor: '#14532d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  active: {backgroundColor: '#86efac'},
  disabled: {opacity: 0.48},
  icon: {width: 32, height: 32, tintColor: '#dcfce7'},
  activeIcon: {tintColor: '#052e16'},
  notice: {marginTop: 6, color: '#334155', fontSize: 14},
});
