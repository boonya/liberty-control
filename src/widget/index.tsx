/* eslint-disable react-native/no-inline-styles -- Widget styles are serialized, not React Native view styles. */
import {MULTIPOINT_URI, sortMultipointHosts} from '@/shared/multipoint-hosts';
import React from 'react';
import {NativeModules} from 'react-native';
import {
  FlexWidget,
  ImageWidget,
  SvgWidget,
  TextWidget,
  type WidgetTaskHandler,
} from 'react-native-android-widget';
import type {
  AmbientMode,
  CandidateId,
  RememberedSelection,
  Snapshot,
} from '@/shared/liberty-control-bridge';
import {batteryGlyph, modeGlyph} from '@/icons/widget';
import {batteryFraction} from '@/shared/battery';

const uk = Intl.DateTimeFormat()
  .resolvedOptions()
  .locale.toLowerCase()
  .startsWith('uk');
const text = (ua: string, en: string) => (uk ? ua : en);
const commands: readonly AmbientMode[] = ['anc', 'normal', 'transparency'];
const modeLabels: Record<AmbientMode, string> = {
  anc: text('ANC, шумозаглушення', 'ANC, noise cancellation'),
  normal: text('Звичайний', 'Normal'),
  transparency: text('Прозорість', 'Transparency'),
};
const batteryLabels = {
  left: text('Лівий навушник', 'Left earbud'),
  right: text('Правий навушник', 'Right earbud'),
  case: text('Кейс', 'Case'),
};
const notices = {
  connectFailed: [
    text('Помилка зв’язку', 'Connect failed'),
    text('Не вдалося підключити', 'Could not connect'),
  ],
  waiting: [
    text('Очікуємо…', 'Waiting…'),
    text('Очікуємо на режим', 'Waiting for mode'),
  ],
  retryMode: [
    text('Вибери ще раз', 'Try again'),
    text(
      'Оновлюємо стан. Вибери режим ще раз.',
      'Refreshing. Select the mode again.',
    ),
  ],
  modeFailed: [
    text('Режим не змінено', 'Mode unconfirmed'),
    text('Режим не підтверджено', 'Mode not confirmed'),
  ],
} as const;
type Notice = keyof typeof notices;
let commandRunning = false;
let initialHostRead: string | undefined;

const padding = 8;
const headerHeight = 24;
const modeHeight = 40;
const batteryHeight = 16;
const rowHeight = 24;
const detail = {fontSize: 12, color: '#dcfce7'} as const;
const widgetStyle = {
  width: 'match_parent',
  height: 'match_parent',
  flexDirection: 'column',
  padding,
  backgroundColor: '#052e16',
  borderRadius: 16,
} as const;
const multipointLink = {
  clickAction: 'OPEN_URI',
  clickActionData: {uri: MULTIPOINT_URI},
} as const;

export function LibertyWidget({
  snapshot,
  height,
  notice,
  remembered,
}: {
  snapshot: Snapshot | null;
  height: number;
  notice?: Notice;
  remembered?: CandidateId;
}) {
  const bluetoothOn =
    snapshot?.bluetooth.permission === 'granted' &&
    snapshot.bluetooth.adapter === 'on';
  const phase = bluetoothOn ? snapshot.channel.phase : 'idle';
  const connected =
    bluetoothOn &&
    !snapshot.channel.error &&
    (phase === 'ready' || phase === 'readOnlyObserved');
  const connecting = phase === 'connecting' || phase === 'validating';
  const context = {
    epoch: snapshot?.ownerEpoch,
    generation: snapshot?.generation,
  };
  const settingsButton = (
    <ImageWidget
      image={require('../icons/settings.png')}
      imageWidth={24}
      imageHeight={24}
      resizeMode="contain"
      clickAction="OPEN_APP"
      accessibilityLabel={text('Налаштування', 'Settings')}
    />
  );

  if (!connected && !connecting) {
    return (
      <FlexWidget style={widgetStyle}>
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

  const mode = snapshot?.ambient?.value;
  const showModes = connected && phase === 'readOnlyObserved';
  const interactive = showModes && !snapshot?.modeIoBusy;
  const levels = snapshot?.battery?.value;
  const batteries = (['left', 'right', 'case'] as const).map((kind) => {
    const reading = levels?.[kind];
    const fraction = batteryFraction(reading);
    const value =
      fraction === null || !reading
        ? text('невідомо', 'unknown')
        : reading.scale === 'steps'
          ? `${reading.value}/${reading.max}`
          : `${reading.value}%`;
    return {kind, fraction, label: `${batteryLabels[kind]}: ${value}`};
  });
  const hosts = snapshot?.multipoint.hosts?.value;
  const rows = sortMultipointHosts(
    hosts?.filter((host) => host.connected === true) ?? [],
  );
  const rowCount = Math.max(
    0,
    Math.floor(
      (height -
        padding * 2 -
        headerHeight -
        batteryHeight -
        (showModes ? modeHeight : 0)) /
        rowHeight,
    ),
  );
  const visibleRows = rows.slice(0, rowCount);
  const overflow = rows.length - visibleRows.length;
  const emptyList = text('Немає підключених пристроїв', 'No connected devices');
  const unknownList = text('Список невідомий', 'List unknown');
  const status = connected
    ? text('Підключено', 'Connected')
    : text('Підключення…', 'Connecting…');
  const statusNotice =
    notice ?? (snapshot?.awaitingMode ? 'waiting' : undefined);
  const [shortMessage, message] = statusNotice
    ? notices[statusNotice]
    : [status, undefined];
  // The launcher receives a bitmap, so only the root label and clickable overlays are accessible.
  const summary = connected
    ? [
        status,
        message,
        mode
          ? `${modeLabels[mode]} (${text('активний режим', 'active mode')})`
          : text('Режим невідомий', 'Mode unknown'),
        ...batteries.map(({label}) => label),
      ]
        .filter(Boolean)
        .join('. ')
    : [status, message].filter(Boolean).join('. ');

  return (
    <FlexWidget style={widgetStyle} accessibilityLabel={summary}>
      <FlexWidget
        style={{
          height: headerHeight,
          width: 'match_parent',
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <FlexWidget style={{width: 0, flex: 1}}>
          <TextWidget
            text={shortMessage}
            maxLines={1}
            truncate="END"
            clickAction={connected ? undefined : 'OPEN_APP'}
            accessibilityLabel={message ?? status}
            style={detail}
          />
        </FlexWidget>
        {showModes && (
          <TextWidget
            text="↻"
            accessibilityLabel={text('Оновити стан', 'Refresh state')}
            clickAction={interactive ? 'REFRESH' : undefined}
            clickActionData={context}
            style={{
              ...detail,
              width: 24,
              height: 24,
              textAlign: 'center',
              fontSize: 16,
              color: interactive ? '#dcfce7' : '#86a38e',
            }}
          />
        )}
        {settingsButton}
      </FlexWidget>
      {showModes && (
        <FlexWidget
          style={{
            width: 'match_parent',
            height: modeHeight,
            flexDirection: 'row',
            justifyContent: 'center',
            flexGap: 6,
          }}
        >
          {commands.map((target) => {
            const active = mode === target;
            const enabled = interactive && !snapshot?.awaitingMode && !active;
            return (
              <FlexWidget
                key={target}
                clickAction={enabled ? 'MODE' : undefined}
                clickActionData={{...context, target}}
                accessibilityLabel={
                  active
                    ? `${modeLabels[target]} (${text('активний', 'active')})`
                    : modeLabels[target]
                }
                style={{
                  width: modeHeight,
                  height: modeHeight,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 10,
                  backgroundColor: active ? '#86efac' : '#14532d',
                }}
              >
                <SvgWidget
                  svg={modeGlyph(
                    target,
                    active ? '#052e16' : enabled ? '#dcfce7' : '#a7bfb0',
                  )}
                  style={{width: 32, height: 32}}
                />
              </FlexWidget>
            );
          })}
        </FlexWidget>
      )}
      {connected && (
        <FlexWidget style={{width: 'match_parent', flexDirection: 'column'}}>
          <FlexWidget
            style={{
              width: 'match_parent',
              height: batteryHeight,
              flexDirection: 'row',
              justifyContent: 'center',
              flexGap: 14,
            }}
          >
            {batteries.map(({kind, fraction}) => (
              <SvgWidget
                key={kind}
                svg={batteryGlyph(kind, fraction)}
                style={{width: batteryHeight, height: batteryHeight}}
              />
            ))}
          </FlexWidget>
          {rowCount > 0 && !rows.length && (
            <FlexWidget
              {...multipointLink}
              accessibilityLabel={`Multipoint: ${hosts ? emptyList : unknownList}`}
              style={{
                width: 'match_parent',
                height: rowHeight,
                justifyContent: 'center',
              }}
            >
              <TextWidget
                text={hosts ? emptyList : unknownList}
                maxLines={1}
                truncate="END"
                style={detail}
              />
            </FlexWidget>
          )}
          {visibleRows.map((host, index) => {
            const name = host.label ?? text('Без назви', 'Unnamed');
            const phone = host.thisPhone
              ? text('цей телефон', 'this phone')
              : undefined;
            const more = index === visibleRows.length - 1 ? overflow : 0;
            return (
              <FlexWidget
                key={host.id}
                {...multipointLink}
                accessibilityLabel={[
                  'Multipoint',
                  name,
                  phone,
                  more ? text(`ще: ${more}`, `more: ${more}`) : undefined,
                ]
                  .filter(Boolean)
                  .join(', ')}
                style={{
                  width: 'match_parent',
                  height: rowHeight,
                  flexDirection: 'row',
                  alignItems: 'center',
                  flexGap: 4,
                }}
              >
                <FlexWidget style={{width: 0, flex: 1}}>
                  <TextWidget
                    text={name}
                    maxLines={1}
                    truncate="END"
                    style={detail}
                  />
                </FlexWidget>
                {phone && (
                  <TextWidget
                    text={phone}
                    maxLines={1}
                    style={{...detail, fontSize: 10}}
                  />
                )}
                {more > 0 && <TextWidget text={`+${more}`} style={detail} />}
              </FlexWidget>
            );
          })}
        </FlexWidget>
      )}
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
  if (
    widgetInfo.widgetName !== 'LibertyWidgetProvider' ||
    widgetAction === 'WIDGET_DELETED'
  )
    return;
  const clicked = widgetAction === 'WIDGET_CLICK';
  const supportedClick =
    clickAction === 'CONNECT_LAST' ||
    clickAction === 'MODE' ||
    clickAction === 'REFRESH';
  let snapshot: Snapshot | null = null;
  let notice: Notice | undefined;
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
    if (clicked && clickAction === 'CONNECT_LAST' && !commandRunning) {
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
            notice = 'connectFailed';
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
      (!clicked || supportedClick) &&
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
    if (
      clicked &&
      (clickAction === 'MODE' || clickAction === 'REFRESH') &&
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
          commands.some((mode) => mode === clickActionData?.target)
        ) {
          const outcome = await native.tryAmbient(
            clickActionData?.target,
            ownerEpoch,
            generation,
          );
          if (outcome === 'stale') {
            await native.refreshAmbient(ownerEpoch, generation);
            notice = 'retryMode';
          } else if (outcome !== 'sent' && outcome !== 'unchanged') {
            notice = 'modeFailed';
          }
        } else if (clickAction === 'REFRESH') {
          await native.refreshAmbient(ownerEpoch, generation);
          await native.refreshHosts(ownerEpoch, generation);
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
  }
  renderWidget(
    <LibertyWidget
      snapshot={snapshot}
      height={widgetInfo.height}
      notice={notice}
      remembered={remembered}
    />,
  );
};
