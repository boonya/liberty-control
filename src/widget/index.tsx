/* eslint-disable react-native/no-inline-styles -- Widget styles are serialized, not React Native view styles. */
import {planHostAction, sortMultipointHosts} from '@/shared/multipoint-hosts';
import React from 'react';
import {NativeModules} from 'react-native';
import {
  FlexWidget,
  ImageWidget,
  TextWidget,
  type WidgetTaskHandler,
} from 'react-native-android-widget';
import type {
  AmbientMode,
  BatteryReading,
  CandidateId,
  HostId,
  RememberedSelection,
  Snapshot,
} from '@/shared/liberty-control-bridge';

const uk = Intl.DateTimeFormat()
  .resolvedOptions()
  .locale.toLowerCase()
  .startsWith('uk');
const text = (ua: string, en: string) => (uk ? ua : en);
const battery = (reading?: BatteryReading | null) =>
  reading?.scale === 'steps'
    ? `${reading.value}/${reading.max}`
    : reading
      ? `${reading.value}%`
      : '—';

const commands: [AmbientMode, string][] = [
  ['anc', 'ANC'],
  ['transparency', text('Прозорість', 'Transparency')],
  ['normal', text('Звичайний', 'Normal')],
];
let commandRunning = false;
let initialHostRead: string | undefined;
type Confirmation = {
  token: number;
  epoch: string;
  generation: number;
  id: HostId;
  connect: boolean;
  label: string;
  secondary: HostId | null;
  secondaryLabel?: string;
  expires: number;
};
const confirmations = new Map<number, Confirmation>();
let nextToken = 0;

export function LibertyWidget({
  snapshot,
  height,
  notice,
  confirmation,
  remembered,
}: {
  snapshot: Snapshot | null;
  height: number;
  notice?: string;
  confirmation?: Confirmation;
  remembered?: CandidateId;
}) {
  const available =
    snapshot?.bluetooth.permission === 'granted' &&
    snapshot.bluetooth.adapter === 'on' &&
    !snapshot.channel.error;
  const phase =
    snapshot?.bluetooth.permission === 'granted' &&
    snapshot.bluetooth.adapter === 'on'
      ? snapshot.channel.phase
      : 'idle';
  const connected =
    available && (phase === 'ready' || phase === 'readOnlyObserved');
  const connecting = phase === 'connecting' || phase === 'validating';
  const levels = snapshot?.battery?.value;
  const mode = snapshot?.ambient?.value;
  const hosts = snapshot?.multipoint.hosts?.value;
  const interactive = phase === 'readOnlyObserved' && !snapshot?.modeIoBusy;
  const context = {
    epoch: snapshot?.ownerEpoch,
    generation: snapshot?.generation,
  };
  const visible = Math.max(1, Math.floor((height - 105) / 20));
  const rows = sortMultipointHosts(hosts ?? [])
    .slice(0, visible)
    .map((host) => {
      const name = host.label ?? text('Без назви', 'Unnamed');
      const phone = host.thisPhone
        ? text(' · цей телефон', ' · this phone')
        : '';
      const status =
        host.connected === undefined ? '' : host.connected ? '● ' : '○ ';
      return {
        ...host,
        label: status + name + phone,
        plan: planHostAction(hosts ?? [], host),
      };
    });
  const detail = {fontSize: 12, color: '#dcfce7'} as const;
  const settingsButton = (
    <ImageWidget
      image={require('./settings.png')}
      imageWidth={24}
      imageHeight={24}
      resizeMode="contain"
      clickAction="OPEN_APP"
      accessibilityLabel={text('Налаштування', 'Settings')}
    />
  );

  if (!connected && !connecting) {
    return (
      <FlexWidget
        style={{
          width: 'match_parent',
          height: 'match_parent',
          flexDirection: 'column',
          padding: 8,
          backgroundColor: '#052e16',
          borderRadius: 16,
        }}
      >
        <FlexWidget
          style={{
            flexDirection: 'row',
            justifyContent: 'flex-end',
            width: 'match_parent',
          }}
        >
          {settingsButton}
        </FlexWidget>
        <FlexWidget
          style={{
            flex: 1,
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            width: 'match_parent',
          }}
        >
          <TextWidget
            text={text('Підключити', 'Connect')}
            clickAction={remembered ? 'CONNECT_LAST' : 'OPEN_APP'}
            clickActionData={
              remembered ? {...context, id: remembered} : undefined
            }
            style={{
              fontSize: 16,
              fontWeight: 'bold',
              color: '#ffffff',
              backgroundColor: '#16a34a',
              paddingHorizontal: 24,
              paddingVertical: 12,
              borderRadius: 24,
            }}
          />
        </FlexWidget>
      </FlexWidget>
    );
  }

  return (
    <FlexWidget
      style={{
        width: 'match_parent',
        height: 'match_parent',
        flexDirection: 'column',
        padding: 8,
        backgroundColor: '#052e16',
        borderRadius: 16,
      }}
    >
      <FlexWidget
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          width: 'match_parent',
        }}
      >
        <TextWidget
          text={
            connected
              ? text('Підключено', 'Connected')
              : connecting
                ? text('Підключення…', 'Connecting…')
                : text('Не підключено', 'Not connected')
          }
          clickAction={connected ? undefined : 'OPEN_APP'}
          style={detail}
        />
        {settingsButton}
      </FlexWidget>
      {!connected && notice && <TextWidget text={notice} style={detail} />}
      {connected && confirmation ? (
        <FlexWidget style={{flexDirection: 'column'}}>
          <TextWidget
            text={`${confirmation.secondary ? text('Перемкнути на', 'Switch to') : confirmation.connect ? text('Підключити', 'Connect') : text('Від’єднати', 'Disconnect')}: ${confirmation.label}?`}
            maxLines={1}
            truncate="END"
            style={detail}
          />
          {confirmation.secondaryLabel && (
            <TextWidget
              text={`${text('Від’єднати', 'Disconnect')}: ${confirmation.secondaryLabel}`}
              maxLines={1}
              truncate="END"
              style={detail}
            />
          )}
          <FlexWidget style={{flexDirection: 'row', flexGap: 8}}>
            <TextWidget
              text={text('Підтвердити', 'Confirm')}
              clickAction="HOST_CONFIRM"
              clickActionData={{token: confirmation.token}}
              style={detail}
            />
            <TextWidget
              text={text('Скасувати', 'Cancel')}
              clickAction="HOST_CANCEL"
              clickActionData={{token: confirmation.token}}
              style={detail}
            />
          </FlexWidget>
        </FlexWidget>
      ) : connected ? (
        <FlexWidget style={{flexDirection: 'column'}}>
          <TextWidget
            text={`L ${battery(levels?.left)} · R ${battery(levels?.right)} · ${text('Кейс', 'Case')} ${battery(levels?.case)}`}
            style={detail}
          />
          <TextWidget
            text={
              mode === 'anc'
                ? text('Шумозаглушення', 'Noise cancellation')
                : mode === 'normal'
                  ? text('Звичайний', 'Normal')
                  : mode === 'transparency'
                    ? text('Прозорість', 'Transparency')
                    : text('Режим невідомий', 'Mode unknown')
            }
            style={detail}
          />
          {phase === 'readOnlyObserved' && (
            <FlexWidget style={{flexDirection: 'row', flexGap: 6}}>
              {commands.map(([target, label]) => (
                <TextWidget
                  key={target}
                  text={label}
                  clickAction={
                    interactive && !snapshot?.awaitingMode && mode !== target
                      ? 'MODE'
                      : undefined
                  }
                  clickActionData={{...context, target}}
                  style={{
                    ...detail,
                    padding: 3,
                    fontWeight: mode === target ? 'bold' : 'normal',
                  }}
                />
              ))}
              <TextWidget
                text="↻"
                accessibilityLabel={text('Оновити стан', 'Refresh state')}
                clickAction={interactive ? 'REFRESH' : undefined}
                clickActionData={context}
                style={{...detail, padding: 3}}
              />
            </FlexWidget>
          )}
          {(notice || snapshot?.awaitingMode) && (
            <TextWidget
              text={notice ?? text('Очікуємо на режим', 'Waiting for mode')}
              style={detail}
            />
          )}
          <TextWidget
            text={`Multipoint${
              hosts?.length
                ? ` (${hosts.length})`
                : hosts
                  ? text(': немає пристроїв', ': no devices')
                  : text(': список невідомий', ': list unknown')
            }`}
            style={detail}
          />
          {rows.map((row) => (
            <TextWidget
              key={row.id}
              text={row.label}
              maxLines={1}
              truncate="END"
              clickAction={
                interactive &&
                snapshot?.multipoint.enabled?.value === true &&
                !snapshot.awaitingMode &&
                row.plan
                  ? 'HOST'
                  : undefined
              }
              clickActionData={{
                ...context,
                id: row.id,
                connect: !!row.plan?.connect,
                secondary: row.plan?.secondary?.id ?? '',
              }}
              style={{...detail, paddingVertical: 2}}
            />
          ))}
          {hosts && hosts.length > visible && (
            <TextWidget
              clickAction="OPEN_APP"
              text={text('Інші пристрої…', 'More devices…')}
              style={detail}
            />
          )}
        </FlexWidget>
      ) : null}
    </FlexWidget>
  );
}

export const libertyWidgetTask: WidgetTaskHandler = async ({
  widgetInfo,
  widgetAction,
  clickAction,
  clickActionData,
  renderWidget,
}) => {
  if (widgetInfo.widgetName !== 'LibertyWidgetProvider') return;
  const widgetId = widgetInfo.widgetId;
  if (widgetAction === 'WIDGET_DELETED') {
    confirmations.delete(widgetId);
    return;
  }
  let snapshot: Snapshot | null = null;
  let notice: string | undefined;
  let remembered: CandidateId | undefined;
  try {
    const native = NativeModules.LibertyControl;
    snapshot = await native.getWidgetSnapshot();
    if (snapshot?.channel.phase === 'idle') {
      // The widget may be the first entry point after a process restart.
      snapshot = await native.getSnapshot();
      const last: RememberedSelection = await native.getRememberedSelection();
      if (
        snapshot?.channel.phase === 'idle' &&
        snapshot.bluetooth.permission === 'granted' &&
        snapshot.bluetooth.adapter === 'on' &&
        snapshot.ownerEpoch === last.ownerEpoch &&
        snapshot.generation === last.generation
      )
        remembered = last.candidateId ?? undefined;
    }
    if (
      widgetAction === 'WIDGET_CLICK' &&
      clickAction === 'CONNECT_LAST' &&
      !commandRunning
    ) {
      commandRunning = true;
      try {
        if (
          remembered &&
          snapshot?.ownerEpoch === clickActionData?.epoch &&
          snapshot?.generation === clickActionData?.generation &&
          remembered === clickActionData?.id
        ) {
          const result = await native.connectReadOnly(remembered);
          if (!result.ok) {
            notice = text('Не вдалося підключити', 'Could not connect');
            if (
              [
                'permissionDenied',
                'permissionBlocked',
                'adapterOff',
                'adapterUnavailable',
                'candidateNotFound',
              ].includes(result.error.code)
            ) {
              remembered = undefined;
              await native.openControlApp();
            }
          }
        } else if (snapshot?.channel.phase === 'idle') {
          await native.openControlApp();
        }
        snapshot = await native.getWidgetSnapshot();
      } finally {
        commandRunning = false;
      }
    }
    if (
      snapshot?.channel.phase === 'readOnlyObserved' &&
      !snapshot.modeIoBusy &&
      !snapshot.multipoint.hosts
    ) {
      const sessionKey = `${snapshot.ownerEpoch}:${snapshot.generation}`;
      if (initialHostRead !== sessionKey) {
        initialHostRead = sessionKey;
        await native.refreshHosts(snapshot.ownerEpoch, snapshot.generation);
        snapshot = await native.getWidgetSnapshot();
      }
    }
    const pending = confirmations.get(widgetId);
    if (
      pending &&
      (pending.expires <= Date.now() ||
        snapshot?.channel.phase !== 'readOnlyObserved' ||
        snapshot.ownerEpoch !== pending.epoch ||
        snapshot.generation !== pending.generation)
    ) {
      confirmations.delete(widgetId);
    }
    const candidate = confirmations.get(widgetId);
    if (
      widgetAction === 'WIDGET_CLICK' &&
      candidate?.token === clickActionData?.token &&
      candidate &&
      (clickAction === 'HOST_CANCEL' || clickAction === 'HOST_CONFIRM')
    ) {
      confirmations.delete(widgetId);
      if (
        clickAction === 'HOST_CONFIRM' &&
        !commandRunning &&
        snapshot?.multipoint.hosts?.value.some(
          (host) =>
            host.id === candidate.id &&
            !host.thisPhone &&
            host.connected === !candidate.connect,
        )
      ) {
        commandRunning = true;
        try {
          const confirmed = await native.setHostConnection(
            candidate.epoch,
            candidate.generation,
            candidate.id,
            candidate.connect,
            candidate.secondary,
          );
          notice = confirmed
            ? text(
                'Зміну Multipoint підтверджено',
                'Multipoint change confirmed',
              )
            : text(
                'Зміну Multipoint не підтверджено',
                'Multipoint change not confirmed',
              );
          snapshot = await native.getWidgetSnapshot();
        } finally {
          commandRunning = false;
        }
      }
    } else if (
      widgetAction === 'WIDGET_CLICK' &&
      !commandRunning &&
      snapshot?.channel.phase === 'readOnlyObserved' &&
      snapshot.ownerEpoch === clickActionData?.epoch &&
      snapshot.generation === clickActionData?.generation
    ) {
      commandRunning = true;
      const {ownerEpoch, generation} = snapshot;
      try {
        if (
          clickAction === 'MODE' &&
          commands.some(([mode]) => mode === clickActionData?.target)
        ) {
          const outcome = await native.tryAmbient(
            clickActionData?.target,
            ownerEpoch,
            generation,
          );
          if (outcome === 'stale') {
            await native.refreshAmbient(ownerEpoch, generation);
            notice = text(
              'Оновлюємо стан. Вибери режим ще раз.',
              'Refreshing. Select the mode again.',
            );
          } else if (outcome !== 'sent' && outcome !== 'unchanged') {
            notice = text('Режим не підтверджено', 'Mode not confirmed');
          }
        } else if (clickAction === 'REFRESH') {
          await native.refreshAmbient(ownerEpoch, generation);
          await native.refreshHosts(ownerEpoch, generation);
        } else if (
          clickAction === 'HOST' &&
          snapshot.multipoint.enabled?.value === true
        ) {
          const hosts = snapshot.multipoint.hosts?.value ?? [];
          const host = hosts.find((item) => item.id === clickActionData?.id);
          const plan = host && planHostAction(hosts, host);
          if (
            host &&
            plan &&
            plan.connect === clickActionData?.connect &&
            (plan.secondary?.id ?? '') === clickActionData?.secondary
          ) {
            confirmations.set(widgetId, {
              token: ++nextToken,
              epoch: ownerEpoch,
              generation,
              id: host.id,
              connect: plan.connect,
              label: host.label ?? text('Без назви', 'Unnamed'),
              secondary: plan.secondary?.id ?? null,
              secondaryLabel: plan.secondary
                ? (plan.secondary.label ?? text('Без назви', 'Unnamed'))
                : undefined,
              expires: Date.now() + 20000,
            });
          }
        }
        snapshot = await native.getWidgetSnapshot();
      } finally {
        commandRunning = false;
      }
    }
  } catch {
    // Never render stale information when the native module is unavailable.
    snapshot = null;
    remembered = undefined;
    confirmations.delete(widgetId);
  }
  renderWidget(
    <LibertyWidget
      snapshot={snapshot}
      height={widgetInfo.height}
      notice={notice}
      confirmation={confirmations.get(widgetId)}
      remembered={remembered}
    />,
  );
};
