import React from 'react';
import {NativeModules} from 'react-native';
import {FlexWidget, TextWidget, type WidgetTaskHandler} from 'react-native-android-widget';
import type {BatteryReading, Snapshot} from './liberty5Bridge';

const uk = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('uk');
const text = (ua: string, en: string) => uk ? ua : en;
const battery = (reading?: BatteryReading | null) => reading?.scale === 'steps'
  ? `${reading.value}/${reading.max}`
  : reading ? `${reading.value}%` : '—';

export function LibertyWidget({snapshot, height}: {snapshot: Snapshot | null; height: number}) {
  const available = snapshot?.bluetooth.permission === 'granted' && snapshot.bluetooth.adapter === 'on' &&
    !snapshot.channel.error;
  const phase = available ? snapshot.channel.phase : 'idle';
  const connected = phase === 'ready' || phase === 'readOnlyObserved';
  const connecting = phase === 'connecting' || phase === 'validating';
  const levels = snapshot?.battery?.value;
  const mode = snapshot?.ambient?.value;
  const hosts = snapshot?.multipoint.hosts?.value;
  const visible = Math.max(1, Math.floor((height - 75) / 15));
  const rows = hosts?.slice(0, visible).map(host => {
    const name = host.label ?? text('Без назви', 'Unnamed');
    const phone = host.thisPhone ? text(' · цей телефон', ' · this phone') : '';
    const status = host.connected === undefined ? '' : host.connected ? '● ' : '○ ';
    return {id: host.id, label: status + name + phone};
  });
  const detail = {fontSize: 12, color: '#e0e7ff'} as const;

  return <FlexWidget clickAction="OPEN_APP" style={{
    width: 'match_parent', height: 'match_parent', flexDirection: 'column',
    padding: 8, backgroundColor: '#172554', borderRadius: 16,
  }}>
    <TextWidget text="Liberty 5 Control" style={{fontSize: 15, fontWeight: 'bold', color: '#ffffff'}} />
    <TextWidget text={connected ? text('Підключено', 'Connected') : connecting
      ? text('Підключення…', 'Connecting…') : text('Не підключено', 'Not connected')} style={detail} />
    {connected ? <FlexWidget style={{flexDirection: 'column'}}>
      <TextWidget text={`L ${battery(levels?.left)} · R ${battery(levels?.right)} · ${text('Кейс', 'Case')} ${battery(levels?.case)}`} style={detail} />
      <TextWidget text={mode === 'anc' ? text('Шумозаглушення', 'Noise cancellation')
        : mode === 'normal' ? text('Звичайний', 'Normal')
        : mode === 'transparency' ? text('Прозорість', 'Transparency')
        : text('Режим невідомий', 'Mode unknown')} style={detail} />
      <TextWidget text={`Multipoint${hosts?.length ? ` (${hosts.length})` : hosts
        ? text(': немає пристроїв', ': no devices') : text(': список невідомий', ': list unknown')}`} style={detail} />
      {rows?.map(row => <TextWidget key={row.id} text={row.label} maxLines={1} truncate="END" style={detail} />)}
    </FlexWidget> : null}
  </FlexWidget>;
}

export const libertyWidgetTask: WidgetTaskHandler = async ({widgetInfo, widgetAction, renderWidget}) => {
  if (widgetInfo.widgetName !== 'LibertyWidgetProvider' || widgetAction === 'WIDGET_DELETED') return;
  let snapshot: Snapshot | null = null;
  try {
    snapshot = await NativeModules.Liberty5Control.getWidgetSnapshot();
  } catch {
    // A renderer without the native module must not display stale information.
  }
  renderWidget(<LibertyWidget snapshot={snapshot} height={widgetInfo.height} />);
};
