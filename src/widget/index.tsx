/* eslint-disable react-native/no-inline-styles -- Widget styles are serialized, not React Native view styles. */
import {sortMultipointHosts} from '@/shared/multipoint-hosts';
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
import {modeGlyph} from '@/icons/widget';
import {batteryLevels} from '@/shared/battery';
import {HEADPHONES_URI, MULTIPOINT_URI} from '@/shared/routes';
import {WidgetBatteryLevels} from './battery-levels';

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

const detail = {fontSize: 12, color: '#dcfce7'} as const;
const widgetStyle = {
  width: 'match_parent',
  height: 'match_parent',
  flexDirection: 'column',
  backgroundColor: '#052e16',
  borderRadius: 16,
} as const;
const arrow = require('../icons/chevron-right.png');

function widgetLayout(width: number, height: number) {
  const horizontal = width >= 268 ? 8 : 4;
  const gap = width >= 268 ? 6 : 4;
  const scale = Math.min(1, height / 128);
  const vertical = Math.floor(8 * scale);
  const wide = height >= 186;
  const header = Math.floor((wide ? 28 : 22) * scale);
  const battery = Math.floor((wide ? 38 : 24) * scale);
  const hosts = Math.floor((wide ? 24 : 18) * scale);
  const inner = Math.max(0, width - 2 * horizontal);
  const free = height - vertical * 2 - header - battery - hosts;
  const mode = Math.max(
    0,
    Math.floor(Math.min(80, (inner - gap * 2) / 3, free)),
  );
  const icon = Math.max(
    0,
    Math.min(64, mode - 8, Math.round(32 + (mode - 48))),
  );
  return {
    horizontal,
    vertical,
    gap,
    header,
    battery,
    hosts,
    inner,
    mode,
    icon,
    spacer: free - mode,
  };
}

export function LibertyWidget({
  snapshot,
  width = 160,
  height = 128,
  notice,
  remembered,
}: {
  snapshot: Snapshot | null;
  width?: number;
  height?: number;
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
    (phase === 'readOnlyObserved' || phase === 'ready');
  const connecting = phase === 'connecting' || phase === 'validating';
  const context = {
    epoch: snapshot?.ownerEpoch,
    generation: snapshot?.generation,
  };
  const errorLabel = notice && notices[notice][1];
  if (!connected) {
    const connect = text('Підключити', 'Connect');
    const progress = text('Підключення…', 'Connecting…');
    return (
      <FlexWidget
        style={{
          ...widgetStyle,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 8,
        }}
        accessibilityLabel={connecting ? progress : errorLabel}
      >
        {connecting ? (
          <TextWidget text={progress} style={detail} />
        ) : (
          <TextWidget
            text={connect}
            accessibilityLabel={
              errorLabel ? `${connect}. ${errorLabel}` : connect
            }
            clickAction={remembered ? 'CONNECT_LAST' : 'OPEN_URI'}
            clickActionData={
              remembered ? {...context, id: remembered} : {uri: HEADPHONES_URI}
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
        )}
      </FlexWidget>
    );
  }

  const layout = widgetLayout(width, height);
  const name = snapshot.channel.deviceName || 'Liberty 5';
  const mode = snapshot.ambient?.value;
  const interactive =
    phase === 'readOnlyObserved' &&
    !snapshot.modeIoBusy &&
    !snapshot.awaitingMode;
  const batteries = batteryLevels(snapshot.battery?.value, uk ? 'uk' : 'en');
  const hosts = snapshot.multipoint.hosts?.value;
  const names = sortMultipointHosts(
    hosts?.filter((host) => host.connected === true) ?? [],
  )
    .map((host) => host.label?.trim())
    .filter(Boolean)
    .join(', ');
  const hostsLabel =
    names ||
    (hosts
      ? text(
          'Немає підключених пристроїв з іменем',
          'No named connected devices',
        )
      : text('Список невідомий', 'List unknown'));
  const statusNotice =
    notice ?? (snapshot.awaitingMode ? 'waiting' : undefined);
  const [shortMessage, message] = statusNotice ? notices[statusNotice] : [];
  const summary = [
    name,
    message,
    mode
      ? `${modeLabels[mode]} (${text('активний режим', 'active mode')})`
      : text('Режим невідомий', 'Mode unknown'),
    ...batteries.map(({label}) => label),
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <FlexWidget
      style={{
        ...widgetStyle,
        paddingHorizontal: layout.horizontal,
        paddingVertical: layout.vertical,
      }}
      accessibilityLabel={summary}
    >
      <FlexWidget
        style={{
          width: 'match_parent',
          height: layout.header,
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
            style={{
              ...detail,
              fontSize: layout.header >= 28 ? 16 : 13,
              fontWeight: 'bold',
            }}
          />
        </FlexWidget>
        <Arrow
          height={layout.header}
          uri={HEADPHONES_URI}
          label={text('Відкрити навушники', 'Open headphones')}
        />
      </FlexWidget>
      <FlexWidget
        style={{
          width: 'match_parent',
          height: layout.mode,
          flexDirection: 'row',
          justifyContent: 'center',
          flexGap: layout.gap,
        }}
      >
        {commands.map((target) => {
          const active = mode === target;
          const enabled = interactive && !active;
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
                width: layout.mode,
                height: layout.mode,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 10,
                backgroundColor: active ? '#86efac' : '#14532d',
              }}
            >
              {layout.icon > 0 && (
                <SvgWidget
                  svg={modeGlyph(
                    target,
                    active ? '#052e16' : enabled ? '#dcfce7' : '#a7bfb0',
                    layout.icon,
                  )}
                  style={{width: layout.icon, height: layout.icon}}
                />
              )}
            </FlexWidget>
          );
        })}
      </FlexWidget>
      <FlexWidget
        style={{
          width: 'match_parent',
          height: 0,
          flex: 1,
          justifyContent: 'center',
        }}
      >
        {layout.spacer >= 20 && shortMessage && (
          <TextWidget
            text={shortMessage}
            maxLines={1}
            truncate="END"
            style={detail}
          />
        )}
      </FlexWidget>
      <WidgetBatteryLevels
        levels={batteries}
        width={layout.inner}
        height={layout.battery}
      />
      <FlexWidget
        style={{
          width: 'match_parent',
          height: layout.hosts,
          flexDirection: 'row',
          alignItems: 'center',
          flexGap: 4,
        }}
      >
        <FlexWidget style={{width: 0, flex: 1}}>
          {names !== '' && (
            <TextWidget
              text={names}
              maxLines={1}
              truncate="END"
              style={detail}
            />
          )}
        </FlexWidget>
        <Arrow
          height={layout.hosts}
          uri={MULTIPOINT_URI}
          label={`Multipoint: ${hostsLabel}`}
        />
      </FlexWidget>
    </FlexWidget>
  );
}

function Arrow({
  height,
  uri,
  label,
}: {
  height: number;
  uri: string;
  label: string;
}) {
  const size = Math.max(1, Math.min(height, 18));
  return (
    <FlexWidget
      style={{
        width: 32,
        height,
        alignItems: 'center',
        justifyContent: 'center',
      }}
      clickAction="OPEN_URI"
      clickActionData={{uri}}
      accessibilityLabel={label}
    >
      <ImageWidget
        image={arrow}
        imageWidth={size}
        imageHeight={size}
        style={{width: size, height: size}}
      />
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
    async function readRemembered(current: Snapshot | null) {
      if (
        current?.channel.phase !== 'idle' ||
        current.bluetooth.permission !== 'granted' ||
        current.bluetooth.adapter !== 'on'
      )
        return undefined;
      const last: RememberedSelection = await native.getRememberedSelection();
      return current.ownerEpoch === last.ownerEpoch &&
        current.generation === last.generation
        ? (last.candidateId ?? undefined)
        : undefined;
    }
    if (snapshot?.channel.phase === 'idle') {
      // The widget may be the first entry point after a process restart.
      snapshot = await native.getSnapshot();
      remembered = await readRemembered(snapshot);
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
          snapshot = await native.getWidgetSnapshot();
          remembered = undefined;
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
              await native.openControlApp();
            } else {
              remembered = await readRemembered(snapshot);
            }
          }
        } else if (
          !snapshot ||
          snapshot.channel.phase === 'idle' ||
          snapshot.bluetooth.adapter !== 'on' ||
          snapshot.bluetooth.permission !== 'granted'
        ) {
          await native.openControlApp();
        }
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
      width={widgetInfo.width}
      height={widgetInfo.height}
      notice={notice}
      remembered={remembered}
    />,
  );
};
