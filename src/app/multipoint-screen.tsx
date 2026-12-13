import React, {useEffect, useRef, useState} from 'react';
import {
  Alert,
  AppState,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {
  Host,
  LibertyControlUiPort,
  Snapshot,
} from '@/shared/liberty-control-bridge';
import {planHostAction, sortMultipointHosts} from '@/shared/multipoint-hosts';

const backIcon = require('./icons/chevron-left.png');
const pinIcon = require('./icons/pin.png');
const unavailable = 'Керування Multipoint недоступне.';
const ok = {text: 'ОК'};
const labelOf = (host: Host) => host.label ?? 'Пристрій без назви';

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
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>
          Multipoint
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Назад"
          onPress={onBack}
          style={styles.iconButton}
        >
          <Image source={backIcon} style={styles.icon} />
        </Pressable>
      </View>
      {available && snapshot && bridge?.refreshHosts ? (
        <MultipointDevices
          key={`${snapshot.ownerEpoch}:${snapshot.generation}`}
          snapshot={snapshot}
          request={bridge.refreshHosts}
          manage={bridge.setHostConnection}
          mark={bridge.markThisPhone}
        />
      ) : (
        <Message>
          {loading && bridge?.refreshHosts
            ? 'Завантаження стану…'
            : `${unavailable} Підключіть навушники в застосунку.`}
        </Message>
      )}
    </>
  );
}

function Message({children}: {children: string}) {
  return (
    <Text accessibilityLiveRegion="polite" style={styles.message}>
      {children}
    </Text>
  );
}

function HostSwitch({
  host,
  enabled,
  onPress,
}: {
  host: Host;
  enabled: boolean;
  onPress: () => void;
}) {
  const checked = host.connected === true;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={
        host.connected === undefined
          ? `${labelOf(host)}: стан невідомий`
          : labelOf(host)
      }
      accessibilityState={{checked: host.connected, disabled: !enabled}}
      disabled={!enabled}
      onPress={onPress}
      style={styles.switchTarget}
    >
      <View
        style={[
          styles.track,
          checked && styles.trackOn,
          !enabled && styles.disabled,
        ]}
      >
        <View style={[styles.thumb, checked && styles.thumbOn]} />
      </View>
    </Pressable>
  );
}

type Bridge = LibertyControlUiPort['bridge'];
function MultipointDevices({
  snapshot,
  request,
  manage,
  mark,
}: {
  snapshot: Snapshot;
  request: NonNullable<Bridge['refreshHosts']>;
  manage: Bridge['setHostConnection'];
  mark: Bridge['markThisPhone'];
}) {
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const mounted = useRef(false);
  const running = useRef(false);
  const dialogOpen = useRef(false);
  const [pending, setPending] = useState(false);
  const {ownerEpoch, generation} = snapshot;

  useEffect(() => {
    mounted.current = true;
    const read = () => {
      if (
        AppState.currentState === 'background' ||
        AppState.currentState === 'inactive' ||
        running.current ||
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
      mounted.current = false;
      clearInterval(timer);
      listener.remove();
    };
  }, [ownerEpoch, generation, request]);

  const blocked = (state: Snapshot) =>
    !!state.modeIoBusy || !!state.awaitingMode || running.current;
  function confirm(title: string, message: string, onConfirm: () => void) {
    if (dialogOpen.current) return;
    dialogOpen.current = true;
    Alert.alert(
      title,
      message,
      [
        {
          text: 'Скасувати',
          style: 'cancel',
          onPress: () => {
            dialogOpen.current = false;
          },
        },
        {
          ...ok,
          onPress: () => {
            dialogOpen.current = false;
            if (mounted.current) onConfirm();
          },
        },
      ],
      {cancelable: false},
    );
  }

  async function perform(action: () => Promise<boolean>, failure: string) {
    running.current = true;
    setPending(true);
    try {
      if (await action()) return;
    } catch {
      // A rejected bridge command has the same outcome as an unconfirmed one.
    } finally {
      running.current = false;
      if (mounted.current) setPending(false);
    }
    if (mounted.current) {
      Alert.alert(failure, undefined, [ok]);
      if (!latest.current.modeIoBusy)
        request(ownerEpoch, generation).catch(() => {});
    }
  }

  const hosts = snapshot.multipoint.hosts?.value;
  const rows = sortMultipointHosts(hosts ?? []);
  const online = rows.filter((host) => host.connected === true);
  const protectedHost = rows.find((host) => host.thisPhone);
  const enabled = snapshot.multipoint.enabled?.value === true;
  const supported = snapshot.multipoint.hostsCapability !== 'unsupported';
  const canEdit = supported && !pending && !blocked(snapshot);

  function confirmSwitch(
    host: Host,
    plan: NonNullable<ReturnType<typeof planHostAction>>,
  ) {
    if (!manage) return;
    const name = labelOf(host);
    const title = plan.secondary
      ? 'Перемкнути пристрій?'
      : plan.connect
        ? 'Підключити пристрій?'
        : 'Від’єднати пристрій?';
    const message = plan.secondary
      ? `Від’єднати «${labelOf(plan.secondary)}» і підключити «${name}»?`
      : `«${name}»`;
    confirm(title, message, () => {
      const current = latest.current;
      const list = current.multipoint.hosts?.value ?? [];
      const target = list.find(({id}) => id === host.id);
      const next = target && planHostAction(list, target);
      if (
        blocked(current) ||
        current.multipoint.enabled?.value !== true ||
        current.multipoint.hostsCapability === 'unsupported' ||
        !next ||
        next.connect !== plan.connect ||
        next.secondary?.id !== plan.secondary?.id
      ) {
        Alert.alert(
          'Стан пристроїв змінився',
          'Перевірте список і спробуйте ще раз.',
          [ok],
        );
        if (!current.modeIoBusy)
          request(ownerEpoch, generation).catch(() => {});
        return;
      }
      perform(
        () =>
          manage(
            ownerEpoch,
            generation,
            host.id,
            plan.connect,
            plan.secondary?.id ?? null,
          ),
        'Зміну Multipoint не підтверджено. Перевірте список.',
      );
    });
  }

  function confirmPin(host: Host) {
    if (!mark) return;
    const previous = protectedHost?.id;
    const replacement = previous
      ? ' Попередня позначка буде замінена.'
      : ' Якщо позначка вже була на іншому пристрої, вона перейде сюди.';
    confirm(
      'Позначити як «Цей телефон»?',
      `«${labelOf(host)}» буде захищено від від’єднання в застосунку.${replacement}`,
      () => {
        const current = latest.current;
        const list = current.multipoint.hosts?.value ?? [];
        if (
          blocked(current) ||
          current.multipoint.hostsCapability === 'unsupported' ||
          list.find(({thisPhone}) => thisPhone)?.id !== previous ||
          !list.some(
            ({id, connected, thisPhone}) =>
              id === host.id && connected === true && !thisPhone,
          )
        ) {
          Alert.alert(
            'Стан пристроїв змінився',
            'Перевірте список і спробуйте ще раз.',
            [ok],
          );
          return;
        }
        perform(
          () => mark(ownerEpoch, generation, host.id),
          'Не вдалося позначити пристрій.',
        );
      },
    );
  }

  return (
    <>
      {!supported || (hosts && (!enabled || !manage)) ? (
        <Message>{unavailable}</Message>
      ) : null}
      {supported && !hosts && <Message>Завантаження списку…</Message>}
      {hosts && !rows.length && <Message>Немає відомих пристроїв.</Message>}
      {supported &&
        enabled &&
        manage &&
        online.length > 0 &&
        !protectedHost?.connected && (
          <Message>{`Жоден підключений пристрій не захищено: можна від’єднати цей телефон і втратити керування. Утримуйте назву пристрою, щоб позначити його як «Цей телефон».${online.length === 2 ? ' Щоб підключити інший пристрій, спочатку від’єднайте один із підключених.' : ''}`}</Message>
        )}
      {rows.map((host) => {
        const plan = planHostAction(rows, host);
        const canPin =
          canEdit && !!mark && host.connected === true && !host.thisPhone;
        return (
          <View key={host.id} style={styles.row}>
            <Pressable
              style={styles.nameTarget}
              accessible
              onLongPress={canPin ? () => confirmPin(host) : undefined}
              accessibilityActions={
                canPin
                  ? [{name: 'longpress', label: 'Позначити як цей телефон'}]
                  : undefined
              }
              onAccessibilityAction={
                canPin
                  ? ({nativeEvent}) => {
                      if (nativeEvent.actionName === 'longpress')
                        confirmPin(host);
                    }
                  : undefined
              }
            >
              <Text style={styles.name}>{labelOf(host)}</Text>
            </Pressable>
            {host.thisPhone ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Цей телефон"
                style={styles.iconButton}
                onPress={() =>
                  Alert.alert(
                    'Цей телефон',
                    'Цей пристрій захищено від перемикання, щоб не від’єднати телефон від навушників. Щоб перенести захист, утримуйте назву іншого підключеного пристрою.',
                    [ok],
                  )
                }
              >
                <Image source={pinIcon} style={styles.icon} />
              </Pressable>
            ) : (
              <HostSwitch
                host={host}
                enabled={canEdit && enabled && !!manage && !!plan}
                onPress={() => {
                  if (plan) confirmSwitch(host, plan);
                }}
              />
            )}
          </View>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  title: {color: '#0f172a', fontSize: 26, fontWeight: '700'},
  iconButton: {
    width: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {width: 24, height: 24, tintColor: '#0f172a'},
  row: {minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12},
  nameTarget: {flex: 1, minHeight: 48, justifyContent: 'center'},
  name: {color: '#0f172a', fontSize: 16},
  message: {color: '#334155', fontSize: 14, marginBottom: 8},
  switchTarget: {minHeight: 48, justifyContent: 'center'},
  track: {
    width: 52,
    height: 32,
    borderWidth: 2,
    borderRadius: 16,
    borderColor: '#64748b',
    backgroundColor: '#e2e8f0',
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  trackOn: {
    alignItems: 'flex-end',
    backgroundColor: '#166534',
    borderColor: '#166534',
    paddingHorizontal: 2,
  },
  thumb: {width: 16, height: 16, borderRadius: 12, backgroundColor: '#475569'},
  thumbOn: {width: 24, height: 24, backgroundColor: '#fff'},
  disabled: {opacity: 0.45},
});
