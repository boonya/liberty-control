import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {Action} from '@/components/primitives';
import type {
  Candidate,
  ErrorCode,
  LibertyControlUiPort,
} from '@/shared/liberty-control-bridge';
import {isReady, useLibertyControl} from '@/shared/use-liberty-control';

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

export function HeadphonesList({
  consumer,
  port,
  selected,
  onSelect,
  onBack,
}: {
  consumer: ReturnType<typeof useLibertyControl>;
  port?: LibertyControlUiPort;
  selected: Candidate | null;
  onSelect: (candidate: Candidate) => void;
  onBack?: () => void;
}) {
  const {snapshot, pending, list, uiError, accessBusy, commandError} =
    consumer.state;
  const phase = snapshot?.channel.phase;
  const connecting = pending === 'connect' || pending === 'connectReadOnly';
  const progress =
    phase === 'connecting'
      ? 'Підключення…'
      : phase === 'validating'
        ? pending === 'connectReadOnly'
          ? 'Очікуємо першого спостереження стану…'
          : 'Перевірка профілю…'
        : phase === 'disconnecting'
          ? 'Відключення…'
          : phase === 'idle' && connecting
            ? 'Очікуємо початку підключення…'
            : null;
  const canDisconnect =
    snapshot?.bluetooth.permission === 'granted' &&
    snapshot.bluetooth.adapter === 'on' &&
    (!!onBack ||
      phase === 'connecting' ||
      phase === 'validating' ||
      connecting);
  const error = commandError ?? snapshot?.channel.error;
  return (
    <>
      <Text accessibilityRole="header" style={styles.title}>
        Вибір навушників
      </Text>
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
      {!onBack && list.kind === 'loaded' && list.history.length > 0 && (
        <>
          <Text style={styles.text}>Попередні підключення</Text>
          {list.history.map((item) => (
            <Action
              key={item.id}
              label={`Підключити: ${item.label}`}
              disabled={phase !== 'idle' || pending !== null || accessBusy}
              onPress={() => {
                onSelect(item);
                if (port?.bridge.connectReadOnly)
                  consumer.connectReadOnly(item.id);
                else consumer.connect(item.id);
              }}
            />
          ))}
        </>
      )}
      <BondedDevices
        consumer={consumer}
        port={port}
        selected={selected}
        onSelect={onSelect}
      />
      {canDisconnect && (
        <Action
          label={
            phase === 'readOnlyObserved' || pending === 'connectReadOnly'
              ? 'Відключити'
              : 'Відключити керування'
          }
          onPress={consumer.disconnect}
          disabled={pending === 'disconnect'}
        />
      )}
      {uiError === 'settings' && (
        <Text style={styles.text}>Не вдалося відкрити налаштування.</Text>
      )}
      {uiError === 'permission' && (
        <Text style={styles.text}>Не вдалося запитати дозвіл Bluetooth.</Text>
      )}
      {onBack && <Action label="Назад" onPress={onBack} />}
    </>
  );
}

function BondedDevices({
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
      {bluetoothSettings}
    </>
  );
}

const styles = StyleSheet.create({
  title: {color: '#0f172a', fontSize: 26, fontWeight: '700'},
  text: {color: '#0f172a', fontSize: 16},
});
