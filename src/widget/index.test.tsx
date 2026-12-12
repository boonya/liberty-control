import {NativeModules} from 'react-native';
import type {WidgetTaskHandler} from 'react-native-android-widget';
import {LibertyWidget, libertyWidgetTask} from '@/widget';
import type {
  CandidateId,
  HostId,
  Snapshot,
} from '@/shared/liberty-control-bridge';

jest.mock('react-native-android-widget', () => ({
  FlexWidget: 'FlexWidget',
  ImageWidget: 'ImageWidget',
  TextWidget: 'TextWidget',
}));

const id = 'headphones' as CandidateId;
const phone = {
  id: 'phone' as HostId,
  label: 'Phone',
  connected: true,
  thisPhone: true,
};
const secondary = {id: 'old' as HostId, label: 'Desktop', connected: true};
const target = {id: 'new' as HostId, label: 'Laptop', connected: false};
const idle: Snapshot = {
  ownerEpoch: 'widget-owner',
  generation: 1,
  revision: 1,
  bluetooth: {permission: 'granted', adapter: 'on'},
  channel: {phase: 'idle', candidateId: null, error: null},
  profile: null,
  battery: null,
  ambient: null,
  multipoint: {
    capability: 'unknown',
    enabled: null,
    hostsCapability: 'unknown',
    hosts: null,
  },
};
const live: Snapshot = {
  ...idle,
  generation: 2,
  revision: 2,
  channel: {phase: 'readOnlyObserved', candidateId: id, error: null},
  multipoint: {
    capability: 'supported',
    enabled: {value: true, observedAtMs: 1},
    hostsCapability: 'supported',
    hosts: {value: [phone, secondary, target], observedAtMs: 1},
  },
};

function fixture(snapshot: Snapshot) {
  const native = {
    getWidgetSnapshot: jest.fn(async () => snapshot),
    getSnapshot: jest.fn(async () => snapshot),
    getRememberedSelection: jest.fn(async () => ({
      ownerEpoch: snapshot.ownerEpoch,
      generation: snapshot.generation,
      candidateId: id as CandidateId | null,
    })),
    connectReadOnly: jest.fn(async () => ({ok: true, value: live})),
    openControlApp: jest.fn(async () => {}),
    setHostConnection: jest.fn(async () => true),
  };
  NativeModules.LibertyControl = native;
  const renderWidget = jest.fn();
  const task = (action: Partial<Parameters<WidgetTaskHandler>[0]> = {}) =>
    libertyWidgetTask({
      widgetInfo: {
        widgetName: 'LibertyWidgetProvider',
        widgetId: 7,
        height: 245,
        width: 250,
        screenInfo: {
          density: 1,
          densityDpi: 160,
          fontScale: 1,
          screenHeightDp: 700,
          screenWidthDp: 350,
        },
      },
      widgetAction: 'WIDGET_UPDATE',
      renderWidget,
      ...action,
    });
  const click = (
    clickAction: string,
    clickActionData: Record<string, unknown>,
  ) => task({widgetAction: 'WIDGET_CLICK', clickAction, clickActionData});
  return {
    native,
    task,
    click,
    latest: () => renderWidget.mock.lastCall?.[0].props,
  };
}

afterEach(() => {
  delete NativeModules.LibertyControl;
});

test('widget confirms a specific swap and cannot replay a consumed confirmation', async () => {
  const {native, click, latest} = fixture(live);
  await click('HOST', {
    epoch: live.ownerEpoch,
    generation: live.generation,
    id: target.id,
    connect: true,
    secondary: secondary.id,
  });
  expect(native.setHostConnection).not.toHaveBeenCalled();
  expect(latest().confirmation).toMatchObject({
    id: target.id,
    secondary: secondary.id,
    secondaryLabel: secondary.label,
  });
  const token = latest().confirmation.token;
  await click('HOST_CONFIRM', {token});
  await click('HOST_CONFIRM', {token});
  expect(native.setHostConnection).toHaveBeenCalledTimes(1);
  expect(native.setHostConnection).toHaveBeenCalledWith(
    live.ownerEpoch,
    live.generation,
    target.id,
    true,
    secondary.id,
  );
});

test('offline widget explicitly connects only to its currently remembered bonded device', async () => {
  const {native, task, click, latest} = fixture(idle);
  await task();
  expect(latest().remembered).toBe(id);
  expect(native.connectReadOnly).not.toHaveBeenCalled();
  const data = {id, epoch: idle.ownerEpoch, generation: idle.generation};
  await click('CONNECT_LAST', data);
  expect(native.connectReadOnly).toHaveBeenCalledWith(id);

  native.getRememberedSelection.mockResolvedValueOnce({
    candidateId: null,
    ownerEpoch: idle.ownerEpoch,
    generation: idle.generation,
  });
  await click('CONNECT_LAST', data);
  expect(native.openControlApp).toHaveBeenCalledTimes(1);
  expect(native.connectReadOnly).toHaveBeenCalledTimes(1);
  expect(latest().remembered).toBeUndefined();
});

function widgetElements(
  tree: unknown,
  type: string,
): Record<string, unknown>[] {
  if (Array.isArray(tree))
    return tree.flatMap((node) => widgetElements(node, type));
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return [];
  const element = tree as {
    type: unknown;
    props: {children?: unknown} & Record<string, unknown>;
  };
  return [
    ...(element.type === type ? [element.props] : []),
    ...widgetElements(element.props.children, type),
  ];
}
function widgetTexts(tree: unknown): Record<string, unknown>[] {
  return widgetElements(tree, 'TextWidget');
}

test('disconnected widget shows only a centered Connect button', () => {
  const withRemembered = LibertyWidget({
    snapshot: idle,
    height: 245,
    remembered: id,
  });
  const texts = widgetTexts(withRemembered);
  expect(texts).toHaveLength(1);
  expect(texts[0].text).toMatch(/Підключити|Connect/);
  expect(texts[0].clickAction).toBe('CONNECT_LAST');
  expect(texts[0].clickActionData).toEqual({
    epoch: idle.ownerEpoch,
    generation: idle.generation,
    id,
  });
  const inner = widgetElements(withRemembered, 'FlexWidget').find(
    (node) =>
      (node.style as {justifyContent?: string})?.justifyContent === 'center',
  );
  expect(inner?.style).toMatchObject({
    justifyContent: 'center',
    alignItems: 'center',
  });
  const settings = widgetElements(withRemembered, 'ImageWidget');
  expect(settings).toHaveLength(1);
  expect(settings[0].clickAction).toBe('OPEN_APP');

  const withoutRemembered = LibertyWidget({snapshot: idle, height: 245});
  const openTexts = widgetTexts(withoutRemembered);
  expect(openTexts).toHaveLength(1);
  expect(openTexts[0].clickAction).toBe('OPEN_APP');
});

test('connecting widget keeps the status text and hides the Connect button', () => {
  const connecting: Snapshot = {
    ...idle,
    channel: {phase: 'connecting', candidateId: id, error: null},
  };
  const texts = widgetTexts(
    LibertyWidget({snapshot: connecting, height: 245, remembered: id}),
  );
  expect(texts.map((node) => node.text)).not.toContain('Liberty Control');
  expect(texts.map((node) => node.text)).toContainEqual(
    expect.stringMatching(/Підключення…|Connecting…/),
  );
  expect(texts.some((node) => node.clickAction === 'CONNECT_LAST')).toBe(false);
  const settings = widgetElements(
    LibertyWidget({snapshot: connecting, height: 245, remembered: id}),
    'ImageWidget',
  );
  expect(settings).toHaveLength(1);
  expect(settings[0].clickAction).toBe('OPEN_APP');
});
