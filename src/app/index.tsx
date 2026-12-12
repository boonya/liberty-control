import {planHostAction, sortMultipointHosts} from '@/shared/multipoint-hosts';
import React, {useEffect, useRef, useState} from 'react';
import {
  Alert,
  AppState,
  BackHandler,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import type {
  AmbientMode,
  BatteryReading,
  Candidate,
  CandidateId,
  ErrorCode,
  LibertyControlUiPort,
  ModeAction,
  ModeSetting,
  Result,
  RfcommEvidence,
  A3957StateEvidence,
  SdpEvidence,
  Snapshot,
} from '@/shared/liberty-control-bridge';
import {nativeLibertyControlPort} from '@/app/native-liberty-control';
import {isReady, useLibertyControl} from '@/app/use-liberty-control';

type Screen = 'home' | 'picker' | 'multipoint';
const unknown = 'Невідомо';

const errorMessage: Record<ErrorCode, string> = {
  permissionDenied: 'Дозвіл Bluetooth відхилено.',
  permissionBlocked: 'Дозвіл Bluetooth заблоковано.',
  adapterUnavailable: 'Bluetooth недоступний.',
  adapterOff: 'Bluetooth вимкнено.',
  candidateNotFound: 'Навушники більше не знайдено серед сполучених пристроїв.',
  busy: 'Інша операція ще триває.',
  notReady: 'З’єднання для керування ще не готове.',
  timeout: 'Час очікування з’єднання або відповіді минув.',
  cancelled: 'Операцію скасовано.',
  transportLost: 'З’єднання для керування втрачено.',
  transportFailure: 'Не вдалося встановити з’єднання для керування.',
  profileUnverified: 'Профіль A3957 не підтверджено.',
  incompatibleProfile: 'Пристрій не сумісний із профілем A3957.',
  invalidResponse: 'Навушники повернули некоректну відповідь.',
  internal: 'Не вдалося виконати операцію.',
};

function Action({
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

function Reading({label, value}: {label: string; value: string}) {
  return <Text style={styles.text}>{`${label}: ${value}`}</Text>;
}

function BatteryIcon({
  label,
  reading,
  kind,
}: {
  label: string;
  reading?: BatteryReading | null;
  kind: 'left' | 'right' | 'case';
}) {
  const ratio = !reading
    ? null
    : reading.scale === 'steps'
      ? reading.max > 0
        ? reading.value / reading.max
        : null
      : reading.value / 100;
  const percent =
    ratio === null ? null : Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  const value =
    percent === null
      ? '—'
      : `${reading?.scale === 'steps' && percent > 0 && percent < 100 ? '≈' : ''}${percent}%`;
  const shape = kind === 'case' ? batteryStyles.case : batteryStyles.bud;
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={batteryStyles.row}
    >
      <View
        style={[
          batteryStyles.icon,
          shape,
          kind === 'right' && batteryStyles.mirror,
        ]}
      >
        {percent !== null && (
          <View style={[batteryStyles.fill, {height: `${percent}%`}]} />
        )}
        {kind === 'case' && <View style={batteryStyles.seam} />}
      </View>
      <View>
        <Text style={styles.text}>{label}</Text>
        <Text style={styles.text}>{value}</Text>
      </View>
    </View>
  );
}

const batteryStyles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 12},
  icon: {
    height: 32,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#7890a8',
    backgroundColor: '#e5edf5',
  },
  bud: {
    width: 19,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    borderBottomLeftRadius: 9,
    borderBottomRightRadius: 4,
  },
  mirror: {transform: [{scaleX: -1}]},
  case: {width: 38, borderRadius: 9},
  fill: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#16a34a',
  },
  seam: {
    position: 'absolute',
    top: 8,
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderColor: '#7890a8',
  },
});

function Observations({snapshot}: {snapshot: Snapshot}) {
  const battery = snapshot.battery?.value;
  const ambient = snapshot.ambient?.value;
  const ambientLabels = {
    normal: 'Звичайний',
    anc: 'ANC',
    transparency: 'Прозорість',
  };
  return (
    <View style={styles.readings}>
      <BatteryIcon label="Лівий навушник" reading={battery?.left} kind="left" />
      <BatteryIcon
        label="Правий навушник"
        reading={battery?.right}
        kind="right"
      />
      <BatteryIcon label="Футляр" reading={battery?.case} kind="case" />
      <Reading
        label="Режим звуку"
        value={ambient ? ambientLabels[ambient] : unknown}
      />
    </View>
  );
}

function SdpDiagnostic({
  id,
  lookup,
  disabled,
}: {
  id: CandidateId;
  lookup: NonNullable<LibertyControlUiPort['lookupSdpServices']>;
  disabled: boolean;
}) {
  const running = useRef(false);
  const [state, setState] = useState<Result<SdpEvidence> | 'running' | null>(
    null,
  );
  async function run() {
    if (disabled || running.current) {
      return;
    }
    running.current = true;
    setState('running');
    try {
      setState(await lookup(id));
    } catch {
      setState({ok: false, error: {code: 'internal', operation: 'sdp'}});
    } finally {
      running.current = false;
    }
  }

  function showUuids(label: string, uuids: string[] | null) {
    return (
      <View>
        <Text style={styles.text}>{label}</Text>
        {uuids?.map((uuid) => (
          <Text key={uuid} style={styles.text} selectable>
            {uuid}
          </Text>
        ))}
        {!uuids?.length && (
          <Text style={styles.text}>
            {uuids ? 'Список порожній.' : 'Список недоступний.'}
          </Text>
        )}
      </View>
    );
  }

  return (
    <>
      <Action
        label="Перевірити UUID сервісів (SDP)"
        onPress={run}
        disabled={disabled || state === 'running'}
      />
      {state === 'running' && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          Очікуємо список UUID від Android…
        </Text>
      )}
      {state &&
        state !== 'running' &&
        (state.ok ? (
          <View style={styles.readings} accessibilityLiveRegion="polite">
            {showUuids('Кеш Android до запиту', state.value.cachedUuids)}
            {showUuids(
              'UUID від Android після запиту (можуть бути з кешу)',
              state.value.observedUuids,
            )}
            <Text style={styles.text}>
              Відповідність UUID каналу RFCOMM не підтверджено.
            </Text>
          </View>
        ) : (
          <Text style={styles.text} accessibilityLiveRegion="polite">
            {state.error.code === 'timeout'
              ? 'Android не надав список UUID за 15 секунд.'
              : state.error.code === 'transportFailure'
                ? 'Android не зміг запустити пошук UUID.'
                : errorMessage[state.error.code]}
          </Text>
        ))}
    </>
  );
}

let nextRfcommRequest = 0;

function RfcommDiagnostic({
  id,
  diagnostic,
  disabled,
  mode = 'transport',
}: {
  id: CandidateId;
  diagnostic: NonNullable<
    LibertyControlUiPort['rfcommDiagnostic' | 'a3957StateDiagnostic']
  >;
  mode?: 'transport' | 'request' | 'passive';
  disabled: boolean;
}) {
  const stateProbe = mode !== 'transport';
  const passive = mode === 'passive';
  const request = useRef<string | null>(null);
  const [state, setState] = useState<
    Result<RfcommEvidence | A3957StateEvidence> | 'running' | null
  >(null);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (next) => {
      if (next !== 'active' && request.current !== null) {
        diagnostic.cancel(request.current);
      }
    });
    return () => {
      listener.remove();
      const active = request.current;
      request.current = null;
      if (active !== null) {
        diagnostic.cancel(active);
      }
    };
  }, [diagnostic]);

  async function run() {
    if (disabled || request.current !== null) {
      return;
    }
    const token = String(++nextRfcommRequest);
    request.current = token;
    setState('running');
    let result: Result<RfcommEvidence | A3957StateEvidence>;
    try {
      result = await diagnostic.run(id, token);
    } catch {
      result = {
        ok: false,
        error: {
          code: 'internal',
          operation: passive
            ? 'a3957PassiveProbe'
            : stateProbe
              ? 'a3957StateProbe'
              : 'rfcommProbe',
        },
      };
    }
    if (request.current === token) {
      request.current = null;
      setState(result);
    }
  }

  return (
    <View style={styles.readings}>
      <Text style={styles.text}>
        {passive
          ? 'Лише для ваших сполучених Liberty 5: слухаємо стан A3957 до 10 секунд на окремому RFCOMM-з’єднанні, не надсилаючи даних застосунку.'
          : stateProbe
            ? 'Лише для ваших сполучених Liberty 5: одна спроба RFCOMM і один запит читання стану A3957, до 10 секунд. Стан може надійти без запиту.'
            : 'Лише для ваших сполучених Liberty 5: одна спроба RFCOMM без обміну даними застосунку, до 10 секунд. Може коротко встановити Bluetooth-з’єднання.'}
      </Text>
      <Text style={styles.text} selectable>
        0cf12d31-fac3-4553-bd80-d6832e7b3957
      </Text>
      <Action
        label={
          passive
            ? 'Запустити пасивне спостереження стану A3957'
            : stateProbe
              ? 'Запустити експериментальне читання стану A3957'
              : 'Запустити експериментальну перевірку RFCOMM'
        }
        onPress={run}
        disabled={disabled || state === 'running'}
      />
      {state === 'running' && (
        <>
          <Text style={styles.text} accessibilityLiveRegion="polite">
            {stateProbe
              ? 'Шукаємо коректний стан A3957…'
              : 'Перевіряємо лише транспорт RFCOMM…'}
          </Text>
          <Action
            label={
              passive
                ? 'Скасувати пасивне спостереження A3957'
                : stateProbe
                  ? 'Скасувати читання стану A3957'
                  : 'Скасувати перевірку RFCOMM'
            }
            onPress={() => {
              if (request.current !== null) {
                diagnostic.cancel(request.current);
              }
            }}
          />
        </>
      )}
      {state && state !== 'running' && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {state.ok
            ? state.value.outcome === 'validA3957StateObserved'
              ? passive
                ? 'Отримано коректний стан A3957 без надсилання даних застосунку. З’єднання закрито.'
                : 'Отримано коректний стан A3957. Його зв’язок із запитом не підтверджено. З’єднання закрито.'
              : 'RFCOMM-з’єднання відкрито й закрито. Протокол A3957 не перевірено.'
            : stateProbe
              ? 'Коректний стан A3957 не підтверджено. ' +
                (state.error.code === 'timeout'
                  ? passive
                    ? 'Спроба не завершилася за 10 секунд. Це не виключає надходження стану без запиту.'
                    : 'Спроба не завершилася за 10 секунд.'
                  : errorMessage[state.error.code])
              : state.error.code === 'timeout'
                ? 'Перевірка RFCOMM не завершилася за 10 секунд.'
                : state.error.code === 'transportFailure'
                  ? 'Не вдалося відкрити або закрити RFCOMM-з’єднання.'
                  : errorMessage[state.error.code]}
        </Text>
      )}
    </View>
  );
}

function Picker({
  consumer,
  port,
  selected,
  onSelect,
}: {
  consumer: ReturnType<typeof useLibertyControl>;
  port: LibertyControlUiPort | undefined;
  selected: Candidate | null;
  onSelect: (candidate: Candidate) => void;
}) {
  const {state, access, reload, connect, connectReadOnly} = consumer;
  const {snapshot, list, accessBusy} = state;
  if (!port) {
    return (
      <Text style={styles.text}>
        Керування через Bluetooth поки недоступне.
      </Text>
    );
  }
  if (state.uiError === 'snapshot') {
    return (
      <>
        <Text style={styles.text}>Не вдалося перевірити стан Bluetooth.</Text>
        <Action label="Повторити перевірку" onPress={reload} />
      </>
    );
  }
  if (!snapshot) {
    return <Text style={styles.text}>Перевіряємо стан Bluetooth…</Text>;
  }
  const {adapter, permission} = snapshot.bluetooth;
  if (adapter === 'unavailable') {
    return <Text style={styles.text}>{errorMessage.adapterUnavailable}</Text>;
  }
  if (permission === 'blocked') {
    return (
      <>
        <Text style={styles.text}>{errorMessage.permissionBlocked}</Text>
        <Action
          label="Налаштування застосунку"
          onPress={() => access('settings')}
          disabled={accessBusy}
        />
      </>
    );
  }
  if (permission !== 'granted') {
    return (
      <>
        <Text style={styles.text}>
          {permission === 'denied'
            ? errorMessage.permissionDenied
            : 'Потрібен дозвіл Bluetooth для перегляду сполучених пристроїв.'}
        </Text>
        <Action
          label={
            permission === 'denied'
              ? 'Повторити запит дозволу'
              : 'Надати дозвіл Bluetooth'
          }
          onPress={() => access('permission')}
          disabled={accessBusy}
        />
      </>
    );
  }

  const bluetoothSettings = (
    <Action
      label="Налаштування Bluetooth"
      onPress={() => access('bluetooth')}
      disabled={accessBusy}
    />
  );
  if (adapter === 'off') {
    return (
      <>
        <Text style={styles.text}>{errorMessage.adapterOff}</Text>
        {bluetoothSettings}
      </>
    );
  }
  if (adapter !== 'on') {
    return (
      <>
        <Text style={styles.text}>Стан Bluetooth невідомий.</Text>
        <Action label="Повторити перевірку" onPress={reload} />
      </>
    );
  }
  if (list.kind === 'error') {
    return (
      <>
        <Text style={styles.text}>{errorMessage[list.error.code]}</Text>
        <Action label="Повторити завантаження" onPress={reload} />
      </>
    );
  }
  if (list.kind !== 'loaded') {
    return <Text style={styles.text}>Завантажуємо сполучені пристрої…</Text>;
  }
  if (!list.candidates.length) {
    return (
      <>
        <Text style={styles.text}>Немає сполучених пристроїв.</Text>
        {bluetoothSettings}
      </>
    );
  }
  const selection = list.candidates.find((item) => item.id === selected?.id);
  const channelWorking =
    snapshot.channel.phase === 'connecting' ||
    snapshot.channel.phase === 'validating' ||
    snapshot.channel.phase === 'disconnecting';
  const actionsDisabled =
    channelWorking || state.pending !== null || accessBusy;
  const retry =
    snapshot.channel.error?.operation === 'connect' ||
    state.commandError?.operation === 'connect';
  return (
    <>
      <Text style={styles.text}>Сполучені пристрої</Text>
      {list.candidates.map((item) => (
        <Action
          key={item.id}
          label={item.label}
          selected={item.id === selected?.id}
          onPress={() => onSelect(item)}
          disabled={actionsDisabled}
        />
      ))}
      {selection && port.lookupSdpServices && (
        <SdpDiagnostic
          key={selection.id}
          id={selection.id}
          lookup={port.lookupSdpServices}
          disabled={actionsDisabled}
        />
      )}
      {selection && port.rfcommDiagnostic && (
        <RfcommDiagnostic
          key={selection.id}
          id={selection.id}
          diagnostic={port.rfcommDiagnostic}
          disabled={actionsDisabled || snapshot.channel.phase !== 'idle'}
        />
      )}
      {selection && port.a3957StateDiagnostic && (
        <RfcommDiagnostic
          key={`state-${selection.id}`}
          id={selection.id}
          diagnostic={port.a3957StateDiagnostic}
          mode="request"
          disabled={actionsDisabled || snapshot.channel.phase !== 'idle'}
        />
      )}
      {selection && port.a3957PassiveDiagnostic && (
        <RfcommDiagnostic
          key={`passive-${selection.id}`}
          id={selection.id}
          diagnostic={port.a3957PassiveDiagnostic}
          mode="passive"
          disabled={actionsDisabled || snapshot.channel.phase !== 'idle'}
        />
      )}
      {selection && port.bridge.connectReadOnly && (
        <Action
          label="Підключити (експериментально)"
          onPress={() => connectReadOnly(selection.id)}
          disabled={actionsDisabled || snapshot.channel.phase !== 'idle'}
        />
      )}
      {selection && !port.bridge.connectReadOnly && (
        <Action
          label={retry ? 'Спробувати підключитися ще раз' : 'Підключити'}
          onPress={() => connect(selection.id)}
          disabled={
            actionsDisabled ||
            (isReady(snapshot) && snapshot.channel.candidateId === selection.id)
          }
        />
      )}
    </>
  );
}

const modeNames: Record<AmbientMode, string> = {
  anc: 'Шумозаглушення',
  transparency: 'Прозорість',
  normal: 'Звичайний',
};
const modeSettingNames: Record<ModeSetting, string> = {
  manual_strength: 'ручний рівень шумозаглушення',
  adaptive_strength: 'адаптивний рівень шумозаглушення',
  transparency_profile: 'профіль прозорості',
  anc_profile: 'профіль шумозаглушення',
  wind_suppression: 'приглушення шуму вітру',
  transportation_profile: 'транспортний профіль',
};

function ExperimentalAmbient({
  snapshot,
  run,
  refresh,
  disabled,
}: {
  snapshot: Snapshot;
  run: NonNullable<LibertyControlUiPort['bridge']['tryAmbient']>;
  refresh?: LibertyControlUiPort['bridge']['refreshAmbient'];
  disabled: boolean;
}) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const locked = pending || snapshot.modeIoBusy || !!snapshot.awaitingMode;
  const [result, setResult] = useState('');
  const targets: [AmbientMode, string][] = [
    ['anc', 'Шумозаглушення'],
    ['transparency', 'Прозорість'],
    ['normal', 'Звичайний'],
  ];

  function confirm(target: AmbientMode, label: string) {
    if (busy.current || locked || disabled) return;
    busy.current = true;
    Alert.alert(
      'Експериментальне перемикання',
      `Увімкнути «${label}»? Команда може змінити підналаштування. Лише одна спроба, без повторів.`,
      [
        {
          text: 'Скасувати',
          style: 'cancel',
          onPress: () => {
            busy.current = false;
          },
        },
        {
          text: 'Перемкнути',
          onPress: async () => {
            setPending(true);
            try {
              const outcome = await run(
                target,
                snapshot.ownerEpoch,
                snapshot.generation,
              );
              setResult(
                {
                  blocked:
                    'Команду заблоковано: стан змінився або з’єднання не готове.',
                  stale:
                    'Команду не надіслано: стан застарів. Натисніть «Оновити стан».',
                  used: 'Очікуємо спостереження вибраного режиму.',
                  unchanged: 'Цей режим уже активний. Команду не надіслано.',
                  unsupported:
                    'Команду не надіслано: блок налаштувань не підтримується.',
                  sent: 'Команду надіслано. Застосування й збереження налаштувань не підтверджено.',
                  unknown:
                    'Результат невідомий. Не повторюйте команду — звірте стан у Soundcore.',
                }[outcome],
              );
            } catch {
              setResult(
                'Результат невідомий. Не повторюйте команду — звірте стан у Soundcore.',
              );
            } finally {
              setPending(false);
              busy.current = false;
            }
          },
        },
      ],
      {cancelable: false},
    );
  }

  return (
    <>
      <Text style={styles.text}>Експериментальне перемикання</Text>
      {snapshot.awaitingMode && (
        <Text style={styles.text}>
          Очікуємо нового спостереження вибраного режиму.
        </Text>
      )}
      {targets.map(([target, label]) => (
        <Action
          key={target}
          label={label}
          onPress={() => confirm(target, label)}
          disabled={disabled || locked || snapshot.ambient?.value === target}
        />
      ))}
      {refresh && (
        <Action
          label="Оновити стан"
          disabled={disabled || pending || !!snapshot.modeIoBusy}
          onPress={async () => {
            if (busy.current) return;
            busy.current = true;
            setPending(true);
            try {
              const sent = await refresh(
                snapshot.ownerEpoch,
                snapshot.generation,
              );
              setResult(
                sent
                  ? 'Запит стану надіслано.'
                  : 'Не вдалося надіслати запит стану.',
              );
            } catch {
              setResult('Не вдалося надіслати запит стану.');
            } finally {
              busy.current = false;
              setPending(false);
            }
          }}
        />
      )}
      {!!result && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {result}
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

function ModeComparison({
  snapshot,
  run,
  disabled,
}: {
  snapshot: Snapshot;
  run: NonNullable<LibertyControlUiPort['bridge']['modeDiagnostic']>;
  disabled: boolean;
}) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const diagnostic = snapshot.modeDiagnostic;
  async function act(action: ModeAction) {
    if (busy.current || disabled) {
      return;
    }
    busy.current = true;
    setPending(true);
    setFailed(false);
    try {
      setFailed(!(await run(action, snapshot.ownerEpoch, snapshot.generation)));
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <Text style={styles.text}>Порівняння режимів · лише читання</Text>
      <Text style={styles.text}>
        Збережіть стан у пам’яті, перемкніть режим на навушниках і порівняйте з
        останнім спостереженням. Порівняння не змінює режим і не запитує стан.
      </Text>
      <Action
        label={
          diagnostic
            ? 'Зберегти новий початковий стан'
            : 'Зберегти початковий стан'
        }
        onPress={() => act('capture')}
        disabled={disabled || pending}
      />
      {diagnostic && (
        <>
          <Action
            label="Порівняти з останнім спостереженням"
            onPress={() => act('compare')}
            disabled={disabled || pending}
          />
          <Action
            label="Очистити порівняння"
            onPress={() => act('clear')}
            disabled={disabled || pending}
          />
        </>
      )}
      <Text style={styles.text} accessibilityLiveRegion="polite">
        {failed
          ? 'Дія недоступна для поточного спостереження.'
          : diagnostic?.kind === 'baselineSaved'
            ? 'Початковий стан збережено в пам’яті.'
            : diagnostic?.kind === 'noNewerFrame'
              ? 'Новішого кадру ще не спостерігали.'
              : diagnostic?.kind === 'inconclusive'
                ? diagnostic.reason === 'opaque_sensitivity_changed'
                  ? 'Порівняння непевне: відрізняється поле з невідомим значенням.'
                  : 'Порівняння непевне: непідтримуваний формат налаштувань.'
                : diagnostic?.kind === 'compared'
                  ? `${modeNames[diagnostic.before]} → ${modeNames[diagnostic.after]}. ` +
                    (diagnostic.changedSettings.length
                      ? `Відмінності: ${diagnostic.changedSettings.map((setting) => modeSettingNames[setting]).join(', ')}. `
                      : 'У перевірених налаштуваннях відмінностей не спостерігали. ') +
                    (diagnostic.windDetectionChanged
                      ? 'Ознака вітру відрізняється.'
                      : 'Ознака вітру збігається.')
                  : null}
      </Text>
      {(diagnostic?.kind === 'compared' ||
        diagnostic?.kind === 'inconclusive') && (
        <Text style={styles.text}>
          Це лише два спостереження, не доказ причини чи збереження налаштувань.
          Останній кадр є початковим для наступного порівняння.
        </Text>
      )}
    </>
  );
}

function Screens({port}: {port?: LibertyControlUiPort}) {
  const [screen, setScreen] = useState<Screen>('home');
  const [selection, setSelection] = useState<{
    candidate: Candidate;
    epoch: string;
    port: LibertyControlUiPort;
  } | null>(null);
  const consumer = useLibertyControl(port, true);
  const {snapshot, commandError, pending, list, uiError} = consumer.state;
  const selected =
    selection?.port === port && selection?.epoch === snapshot?.ownerEpoch
      ? (selection?.candidate ?? null)
      : list.kind === 'loaded'
        ? list.preferred
        : null;

  useEffect(() => {
    if (screen === 'home') {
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

  const readOnly =
    snapshot?.channel.phase === 'readOnlyObserved' &&
    snapshot.channel.candidateId !== null &&
    snapshot.channel.error === null &&
    snapshot.bluetooth.permission === 'granted' &&
    snapshot.bluetooth.adapter === 'on';
  useEffect(() => {
    if (readOnly)
      setScreen((previous) => (previous === 'picker' ? 'home' : previous));
    else
      setScreen((previous) => (previous === 'multipoint' ? 'home' : previous));
  }, [readOnly]);
  const ready = snapshot !== null && isReady(snapshot);
  const activeId = snapshot?.channel.candidateId;
  const listedDevice =
    list.kind === 'loaded'
      ? list.candidates.find((item) => item.id === activeId)
      : undefined;
  const activeLabel =
    listedDevice?.label ??
    (selected?.id === activeId ? selected?.label : undefined);
  const phase = snapshot?.channel.phase;
  const progressLabels = {
    connecting: 'Підключення…',
    validating:
      pending === 'connectReadOnly'
        ? 'Очікуємо першого спостереження стану…'
        : 'Перевірка профілю…',
    disconnecting: 'Відключення…',
    ready: null,
    readOnlyObserved: null,
    idle:
      pending === 'connect' || pending === 'connectReadOnly'
        ? 'Очікуємо початку підключення…'
        : null,
  };
  const progress = phase ? progressLabels[phase] : null;
  const error = commandError ?? snapshot?.channel.error;
  const canDisconnect =
    snapshot?.bluetooth.permission === 'granted' &&
    snapshot.bluetooth.adapter === 'on' &&
    (ready ||
      readOnly ||
      phase === 'connecting' ||
      phase === 'validating' ||
      pending === 'connect' ||
      pending === 'connectReadOnly');
  const homeTitle =
    readOnly || ready
      ? (activeLabel ?? 'Liberty 5')
      : 'Навушники не підключено';

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>
          {screen === 'multipoint'
            ? 'Multipoint'
            : screen === 'picker'
              ? 'Вибір навушників'
              : homeTitle}
        </Text>
        {screen === 'picker' && activeLabel !== undefined && (
          <Text style={styles.text}>{activeLabel}</Text>
        )}
        {progress && (
          <Text style={styles.text} accessibilityLiveRegion="polite">
            {progress}
          </Text>
        )}
        {error && (
          <Text style={styles.text} accessibilityLiveRegion="polite">
            {errorMessage[error.code]}
          </Text>
        )}
        {readOnly && snapshot && screen !== 'multipoint' && (
          <>
            <Text style={styles.text}>Підключено (експериментально)</Text>
            <Observations snapshot={snapshot} />
            {port?.bridge.refreshHosts && (
              <Action
                label="Multipoint"
                onPress={() => setScreen('multipoint')}
              />
            )}
            {port?.bridge.tryAmbient && (
              <ExperimentalAmbient
                key={`trial:${snapshot.ownerEpoch}:${snapshot.generation}`}
                snapshot={snapshot}
                run={port.bridge.tryAmbient}
                refresh={port.bridge.refreshAmbient}
                disabled={pending !== null}
              />
            )}
            {port?.bridge.modeDiagnostic && (
              <ModeComparison
                key={`${snapshot.ownerEpoch}:${snapshot.generation}`}
                snapshot={snapshot}
                run={port.bridge.modeDiagnostic}
                disabled={pending !== null}
              />
            )}
          </>
        )}
        {ready && snapshot && (
          <>
            <Text style={styles.text}>Керування підключено (A3957)</Text>
            <Observations snapshot={snapshot} />
            <Action
              label="Оновити стан"
              onPress={consumer.refresh}
              disabled={pending !== null}
            />
          </>
        )}
        {canDisconnect && screen !== 'multipoint' && (
          <Action
            label={
              readOnly || pending === 'connectReadOnly'
                ? 'Відключити'
                : 'Відключити керування'
            }
            onPress={consumer.disconnect}
            disabled={pending === 'disconnect'}
          />
        )}
        {screen === 'multipoint' &&
          readOnly &&
          snapshot &&
          port?.bridge.refreshHosts && (
            <>
              <Action label="Назад" onPress={() => setScreen('home')} />
              <MultipointHostsRequest
                key={`hosts:${snapshot.ownerEpoch}:${snapshot.generation}`}
                snapshot={snapshot}
                request={port.bridge.refreshHosts}
                manage={port.bridge.setHostConnection}
                mark={port.bridge.markThisPhone}
              />
            </>
          )}
        {screen === 'home' && !readOnly && (
          <>
            {!ready && (
              <>
                <Action
                  label="Сполучити в налаштуваннях Bluetooth"
                  onPress={() => consumer.access('bluetooth')}
                  disabled={!port || consumer.state.accessBusy}
                />
                {list.kind === 'loaded' && list.history.length > 0 && (
                  <>
                    <Text style={styles.text}>Попередні підключення</Text>
                    {list.history.map((item) => (
                      <Action
                        key={item.id}
                        label={item.label}
                        onPress={() =>
                          port?.bridge.connectReadOnly
                            ? consumer.connectReadOnly(item.id)
                            : consumer.connect(item.id)
                        }
                        disabled={phase !== 'idle' || pending !== null}
                      />
                    ))}
                  </>
                )}
                {uiError === 'settings' && (
                  <Text style={styles.text}>
                    Не вдалося відкрити налаштування.
                  </Text>
                )}
              </>
            )}
            <Action
              label="Вибрати навушники"
              onPress={() => setScreen('picker')}
            />
          </>
        )}
        {screen === 'picker' && (
          <>
            <Picker
              consumer={consumer}
              port={port}
              selected={selected}
              onSelect={(candidate) => {
                if (port && snapshot) {
                  setSelection({port, epoch: snapshot.ownerEpoch, candidate});
                }
              }}
            />
            {uiError === 'settings' && (
              <Text style={styles.text}>Не вдалося відкрити налаштування.</Text>
            )}
            {uiError === 'permission' && (
              <Text style={styles.text}>
                Не вдалося запитати дозвіл Bluetooth.
              </Text>
            )}
            <Action label="Назад" onPress={() => setScreen('home')} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

export default function App({
  port = nativeLibertyControlPort,
}: {
  port?: LibertyControlUiPort;
}) {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <Screens port={port} />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 16,
  },
  title: {
    color: '#0f172a',
    fontSize: 26,
    fontWeight: '700',
    textAlign: 'center',
  },
  text: {
    color: '#0f172a',
    fontSize: 16,
    textAlign: 'center',
  },
  readings: {
    gap: 4,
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
