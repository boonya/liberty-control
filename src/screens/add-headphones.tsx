import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {DeviceRow} from '@/components/device-row';
import {Action} from '@/components/primitives';
import {TitleBar} from '@/components/title-bar';
import {errorMessage} from '@/shared/control-errors';
import type {Candidate} from '@/shared/liberty-control-bridge';
import type {useLibertyControl} from '@/shared/use-liberty-control';

export function AddHeadphones({
  consumer,
  available,
  disabled,
  status,
  onDevice,
  onBack,
}: {
  consumer: ReturnType<typeof useLibertyControl>;
  available: boolean;
  disabled: boolean;
  status?: string;
  onDevice: (device: Candidate) => void;
  onBack: () => void;
}) {
  const {snapshot, list, uiError, accessBusy} = consumer.state;
  const {access, reload} = consumer;
  const locked = accessBusy || disabled;
  let body: React.ReactNode;
  if (!available)
    body = <Message>Керування через Bluetooth поки недоступне.</Message>;
  else if (uiError === 'snapshot')
    body = (
      <>
        <Message>Не вдалося перевірити стан Bluetooth.</Message>
        <Action
          label="Повторити перевірку"
          onPress={reload}
          disabled={locked}
        />
      </>
    );
  else if (!snapshot) body = <Message>Перевіряємо стан Bluetooth…</Message>;
  else if (snapshot.bluetooth.adapter === 'unavailable')
    body = <Message>{errorMessage.adapterUnavailable}</Message>;
  else if (snapshot.bluetooth.permission === 'blocked')
    body = (
      <>
        <Message>{errorMessage.permissionBlocked}</Message>
        <Action
          label="Налаштування застосунку"
          onPress={() => access('settings')}
          disabled={locked}
        />
      </>
    );
  else if (snapshot.bluetooth.permission !== 'granted') {
    const denied = snapshot.bluetooth.permission === 'denied';
    body = (
      <>
        <Message>
          {denied
            ? errorMessage.permissionDenied
            : 'Потрібен дозвіл Bluetooth для перегляду сполучених пристроїв.'}
        </Message>
        <Action
          label={denied ? 'Повторити запит дозволу' : 'Надати дозвіл Bluetooth'}
          onPress={() => access('permission')}
          disabled={locked}
        />
      </>
    );
  } else {
    let rows: React.ReactNode;
    if (snapshot.bluetooth.adapter === 'off')
      rows = <Message>{errorMessage.adapterOff}</Message>;
    else if (snapshot.bluetooth.adapter !== 'on')
      rows = (
        <>
          <Message>Стан Bluetooth невідомий.</Message>
          <Action
            label="Повторити перевірку"
            onPress={reload}
            disabled={locked}
          />
        </>
      );
    else if (list.kind === 'error')
      rows = (
        <>
          <Message>{errorMessage[list.error.code]}</Message>
          <Action
            label="Повторити завантаження"
            onPress={reload}
            disabled={locked}
          />
        </>
      );
    else if (list.kind !== 'loaded')
      rows = <Message>Завантажуємо сполучені пристрої…</Message>;
    else {
      const known = new Set(list.history.map(({id}) => id));
      const devices = list.candidates
        .filter(({id}) => !known.has(id))
        .sort(
          (a, b) =>
            a.label.localeCompare(b.label, undefined, {sensitivity: 'base'}) ||
            (a.displayAddress ?? '').localeCompare(b.displayAddress ?? '') ||
            a.id.localeCompare(b.id),
        );
      rows = devices.length ? (
        <View>
          {devices.map((device) => (
            <DeviceRow
              key={device.id}
              device={device}
              disabled={locked}
              onPress={() => onDevice(device)}
            />
          ))}
        </View>
      ) : (
        <Message>Немає нових сполучених пристроїв.</Message>
      );
    }
    body = (
      <>
        {rows}
        <Action
          label="Налаштування Bluetooth"
          onPress={() => access('bluetooth')}
          disabled={locked}
        />
      </>
    );
  }
  return (
    <>
      <TitleBar title="Додати навушники" onAction={onBack} />
      {status && <Message>{status}</Message>}
      {body}
      {uiError === 'settings' && (
        <Message>Не вдалося відкрити налаштування.</Message>
      )}
      {uiError === 'permission' && (
        <Message>Не вдалося запитати дозвіл Bluetooth.</Message>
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
const styles = StyleSheet.create({message: {fontSize: 14, color: '#334155'}});
