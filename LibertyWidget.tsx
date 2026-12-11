import React from 'react';
import {NativeModules} from 'react-native';
import {FlexWidget, TextWidget, type WidgetTaskHandler} from 'react-native-android-widget';
import type {AmbientMode, BatteryReading, Snapshot} from './liberty5Bridge';

const uk = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('uk');
const text = (ua: string, en: string) => uk ? ua : en;
const battery = (reading?: BatteryReading | null) => reading?.scale === 'steps'
  ? `${reading.value}/${reading.max}`
  : reading ? `${reading.value}%` : '—';

const commands: [AmbientMode, string][] = [['anc', 'ANC'], ['transparency', text('Прозорість', 'Transparency')], ['normal', text('Звичайний', 'Normal')]];
let commandRunning = false;

export function LibertyWidget({snapshot, height, notice}: {snapshot: Snapshot | null; height: number; notice?: string}) {
  const available = snapshot?.bluetooth.permission === 'granted' && snapshot.bluetooth.adapter === 'on' &&
    !snapshot.channel.error;
  const phase = available ? snapshot.channel.phase : 'idle';
  const connected = phase === 'ready' || phase === 'readOnlyObserved';
  const connecting = phase === 'connecting' || phase === 'validating';
  const levels = snapshot?.battery?.value;
  const mode = snapshot?.ambient?.value;
  const hosts = snapshot?.multipoint.hosts?.value;
  const interactive = phase === 'readOnlyObserved' && !snapshot?.modeIoBusy;
  const context = {epoch: snapshot?.ownerEpoch, generation: snapshot?.generation};
  const visible = Math.max(1, Math.floor((height - 105) / 20));
  const rows = hosts?.slice(0, visible).map(host => {
    const name = host.label ?? text('Без назви', 'Unnamed');
    const phone = host.thisPhone ? text(' · цей телефон', ' · this phone') : '';
    const status = host.connected === undefined ? '' : host.connected ? '● ' : '○ ';
    return {...host, label: status + name + phone};
  });
  const detail = {fontSize: 12, color: '#e0e7ff'} as const;

  return <FlexWidget style={{
    width: 'match_parent', height: 'match_parent', flexDirection: 'column',
    padding: 8, backgroundColor: '#172554', borderRadius: 16,
  }}>
    <TextWidget clickAction="OPEN_APP" text="Liberty 5 Control" style={{fontSize: 15, fontWeight: 'bold', color: '#ffffff'}} />
    <TextWidget text={connected ? text('Підключено', 'Connected') : connecting
      ? text('Підключення…', 'Connecting…') : text('Не підключено', 'Not connected')} clickAction={connected ? undefined : 'OPEN_APP'} style={detail} />
    {connected ? <FlexWidget style={{flexDirection: 'column'}}>
      <TextWidget text={`L ${battery(levels?.left)} · R ${battery(levels?.right)} · ${text('Кейс', 'Case')} ${battery(levels?.case)}`} style={detail} />
      <TextWidget text={mode === 'anc' ? text('Шумозаглушення', 'Noise cancellation')
        : mode === 'normal' ? text('Звичайний', 'Normal')
        : mode === 'transparency' ? text('Прозорість', 'Transparency')
        : text('Режим невідомий', 'Mode unknown')} style={detail} />
      {phase === 'readOnlyObserved' && <FlexWidget style={{flexDirection: 'row', flexGap: 6}}>
        {commands.map(([target, label]) => <TextWidget key={target} text={label}
          clickAction={interactive && !snapshot?.awaitingMode && mode !== target ? 'MODE' : undefined}
          clickActionData={{...context, target}} style={{...detail, padding: 3, fontWeight: mode === target ? 'bold' : 'normal'}} />)}
        <TextWidget text="↻" accessibilityLabel={text('Оновити стан', 'Refresh state')}
          clickAction={interactive ? 'REFRESH' : undefined} clickActionData={context} style={{...detail, padding: 3}} />
      </FlexWidget>}
      {(notice || snapshot?.awaitingMode) && <TextWidget text={notice ?? text('Очікуємо на режим', 'Waiting for mode')} style={detail} />}
      <TextWidget text={`Multipoint${hosts?.length ? ` (${hosts.length})` : hosts
        ? text(': немає пристроїв', ': no devices') : text(': список невідомий', ': list unknown')}`} style={detail} />
      {rows?.map(row => <TextWidget key={row.id} text={row.label} maxLines={1} truncate="END"
        clickAction={interactive && snapshot?.multipoint.enabled?.value === true && !row.thisPhone &&
          row.connected !== undefined && (row.connected || (hosts?.filter(host => host.connected).length ?? 0) < 2) && hosts?.some(host => host.thisPhone && host.connected) ? 'HOST' : undefined}
        clickActionData={{...context, id: row.id, connect: !row.connected}} style={{...detail, paddingVertical: 2}} />)}
      {hosts && hosts.length > visible && <TextWidget clickAction="OPEN_APP" text={text('Інші пристрої…', 'More devices…')} style={detail} />}
    </FlexWidget> : null}
  </FlexWidget>;
}

export const libertyWidgetTask: WidgetTaskHandler = async ({
  widgetInfo, widgetAction, clickAction, clickActionData, renderWidget,
}) => {
  if (widgetInfo.widgetName !== 'LibertyWidgetProvider' || widgetAction === 'WIDGET_DELETED') return;
  let snapshot: Snapshot | null = null;
  let notice: string | undefined;
  try {
    const native = NativeModules.Liberty5Control;
    snapshot = await native.getWidgetSnapshot();
    if (widgetAction === 'WIDGET_CLICK' && !commandRunning && snapshot?.channel.phase === 'readOnlyObserved' &&
        snapshot.ownerEpoch === clickActionData?.epoch && snapshot.generation === clickActionData?.generation) {
      commandRunning = true;
      const {ownerEpoch, generation} = snapshot;
      try {
        if (clickAction === 'MODE' && commands.some(([mode]) => mode === clickActionData?.target)) {
          const outcome = await native.tryAmbient(clickActionData?.target, ownerEpoch, generation);
          if (outcome === 'stale') {
            await native.refreshAmbient(ownerEpoch, generation);
            notice = text('Оновлюємо стан. Вибери режим ще раз.', 'Refreshing. Select the mode again.');
          } else if (outcome !== 'sent' && outcome !== 'unchanged') {
            notice = text('Режим не підтверджено', 'Mode not confirmed');
          }
        } else if (clickAction === 'REFRESH') {
          await native.refreshAmbient(ownerEpoch, generation);
          await native.refreshHosts(ownerEpoch, generation);
        } else if (clickAction === 'HOST' && typeof clickActionData?.connect === 'boolean' &&
            snapshot.multipoint.hosts?.value.some(host => host.thisPhone && host.connected) &&
            snapshot.multipoint.hosts?.value.some(host => host.id === clickActionData?.id &&
              !host.thisPhone && host.connected === !clickActionData?.connect)) {
          if (!(await native.widgetSetHostConnection(ownerEpoch, generation, clickActionData.id, clickActionData.connect))) {
            notice = text('Зміну Multipoint не підтверджено', 'Multipoint change not confirmed');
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
  }
  renderWidget(<LibertyWidget snapshot={snapshot} height={widgetInfo.height} notice={notice} />);
};
