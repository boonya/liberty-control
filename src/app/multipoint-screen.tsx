import React, {useEffect, useRef, useState} from 'react';
import {Alert, AppState, StyleSheet, Text, View} from 'react-native';
import type {
  LibertyControlUiPort,
  Snapshot,
} from '@/shared/liberty-control-bridge';
import {planHostAction, sortMultipointHosts} from '@/shared/multipoint-hosts';
import {Action, Reading} from './ui-primitives';

const unknown = 'Невідомо';

export function MultipointScreen({
  snapshot,
  available,
  loading,
  bridge,
  onBack,
}: {
  snapshot: Snapshot | null;
  available: boolean;
  loading: boolean;
  bridge?: LibertyControlUiPort['bridge'];
  onBack: () => void;
}) {
  return (
    <>
      <Text accessibilityRole="header" style={styles.title}>
        Multipoint
      </Text>
      <Action label="Назад" onPress={onBack} />
      {available && snapshot && bridge?.refreshHosts ? (
        <MultipointHostsRequest
          key={`${snapshot.ownerEpoch}:${snapshot.generation}`}
          snapshot={snapshot}
          request={bridge.refreshHosts}
          manage={bridge.setHostConnection}
          mark={bridge.markThisPhone}
        />
      ) : (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {loading && bridge?.refreshHosts
            ? 'Завантаження стану…'
            : 'Керування Multipoint недоступне. Підключіть навушники в застосунку.'}
        </Text>
      )}
    </>
  );
}

function MultipointHostsRequest({
  snapshot,
  request,
  manage,
  mark,
}: {
  snapshot: Snapshot;
  request: NonNullable<LibertyControlUiPort['bridge']['refreshHosts']>;
  manage?: LibertyControlUiPort['bridge']['setHostConnection'];
  mark?: LibertyControlUiPort['bridge']['markThisPhone'];
}) {
  const busy = useRef(false);
  const [result, setResult] = useState('');
  const [pending, setPending] = useState(false);
  const {ownerEpoch, generation, modeIoBusy} = snapshot;
  const latest = useRef(snapshot);
  latest.current = snapshot;

  useEffect(() => {
    const read = () => {
      if (
        AppState.currentState === 'background' ||
        AppState.currentState === 'inactive' ||
        busy.current ||
        latest.current.modeIoBusy
      )
        return;
      request(ownerEpoch, generation).catch(() => {});
    };
    read();
    const timer = setInterval(read, 10000);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') read();
    });
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [ownerEpoch, generation, request]);

  const hosts = sortMultipointHosts(snapshot.multipoint.hosts?.value ?? []);
  const enabled = snapshot.multipoint.enabled?.value;
  return (
    <>
      <Reading
        label="Multipoint"
        value={
          enabled === undefined ? unknown : enabled ? 'Увімкнено' : 'Вимкнено'
        }
      />
      {!hosts.length && (
        <Reading
          label="Пристрої Multipoint"
          value={snapshot.multipoint.hosts ? 'Немає' : unknown}
        />
      )}
      {hosts.map((host) => {
        const label = host.label ?? 'Пристрій без назви';
        const status =
          host.connected === undefined
            ? unknown
            : host.connected
              ? 'підключено'
              : 'не підключено';
        const plan = planHostAction(hosts, host);
        return (
          <View key={host.id}>
            <Reading
              label={label + (host.thisPhone ? ' · Цей телефон' : '')}
              value={status}
            />
            {manage && plan && enabled === true && (
              <Action
                label={`${plan.secondary ? 'Перемкнути на' : plan.connect ? 'Підключити' : 'Від’єднати'}: ${label}`}
                disabled={pending || !!modeIoBusy || !!snapshot.awaitingMode}
                onPress={() =>
                  Alert.alert(
                    'Підтвердити зміну Multipoint?',
                    plan.secondary
                      ? `Від’єднати ${plan.secondary.label ?? 'пристрій без назви'} і підключити ${label}?`
                      : label,
                    [
                      {text: 'Скасувати', style: 'cancel'},
                      {
                        text: 'Підтвердити',
                        onPress: async () => {
                          if (busy.current) return;
                          busy.current = true;
                          setPending(true);
                          try {
                            const confirmed = await manage(
                              ownerEpoch,
                              generation,
                              host.id,
                              plan.connect,
                              plan.secondary?.id ?? null,
                            );
                            setResult(
                              confirmed
                                ? 'Зміну Multipoint підтверджено.'
                                : 'Зміну Multipoint не підтверджено. Перевірте список.',
                            );
                          } catch {
                            setResult(
                              'Зміну Multipoint не підтверджено. Перевірте список.',
                            );
                          } finally {
                            busy.current = false;
                            setPending(false);
                          }
                        },
                      },
                    ],
                  )
                }
              />
            )}
          </View>
        );
      })}
      {mark &&
        !hosts.some((host) => host.thisPhone) &&
        hosts
          .filter((host) => host.connected)
          .map((host) => (
            <Action
              key={`mark:${host.id}`}
              label={`Це мій телефон: ${host.label ?? 'Пристрій без назви'}`}
              disabled={pending || !!modeIoBusy}
              onPress={() =>
                Alert.alert(
                  'Позначити як цей телефон?',
                  'Застосунок блокуватиме від’єднання цього пристрою.',
                  [
                    {text: 'Скасувати', style: 'cancel'},
                    {
                      text: 'Позначити',
                      onPress: async () => {
                        if (busy.current) return;
                        busy.current = true;
                        setPending(true);
                        try {
                          const saved = await mark(
                            ownerEpoch,
                            generation,
                            host.id,
                          );
                          setResult(
                            saved
                              ? 'Телефон позначено.'
                              : 'Не вдалося позначити пристрій.',
                          );
                        } catch {
                          setResult('Не вдалося позначити пристрій.');
                        } finally {
                          busy.current = false;
                          setPending(false);
                        }
                      },
                    },
                  ],
                )
              }
            />
          ))}
      {!!result && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {result}
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  title: {
    color: '#0f172a',
    fontSize: 26,
    fontWeight: '700',
    textAlign: 'center',
  },
  text: {color: '#0f172a', fontSize: 16, textAlign: 'center'},
});
