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
  SvgWidget: 'SvgWidget',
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
    refreshHosts: jest.fn(async () => {}),
    refreshAmbient: jest.fn(async () => {}),
    tryAmbient: jest.fn(async () => 'sent'),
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

test('old widget host actions do not initiate Bluetooth commands', async () => {
  const {native, click} = fixture({
    ...live,
    multipoint: {...live.multipoint, hosts: null},
  });
  const data = {
    epoch: live.ownerEpoch,
    generation: live.generation,
    id: target.id,
    token: 1,
  };
  for (const action of ['HOST', 'HOST_CONFIRM', 'HOST_CANCEL'])
    await click(action, data);
  expect(native.setHostConnection).not.toHaveBeenCalled();
  expect(native.refreshHosts).not.toHaveBeenCalled();
  expect(native.tryAmbient).not.toHaveBeenCalled();
});

test('mode and refresh clicks are scoped to the current session', async () => {
  const {native, click} = fixture(live);
  const context = {epoch: live.ownerEpoch, generation: live.generation};
  await click('MODE', {...context, target: 'normal'});
  await click('MODE', {...context, generation: 1, target: 'anc'});
  expect(native.tryAmbient).toHaveBeenCalledTimes(1);
  expect(native.tryAmbient).toHaveBeenCalledWith(
    'normal',
    context.epoch,
    context.generation,
  );
  await click('REFRESH', context);
  expect(native.refreshAmbient).toHaveBeenCalledWith(
    context.epoch,
    context.generation,
  );
  expect(native.refreshHosts).toHaveBeenCalledWith(
    context.epoch,
    context.generation,
  );
});

test('offline widget explicitly connects only to its currently remembered bonded device', async () => {
  const {native, task, click, latest} = fixture(idle);
  await task();
  expect(latest().remembered).toBe(id);
  expect(native.connectReadOnly).not.toHaveBeenCalled();
  const data = {id, epoch: idle.ownerEpoch, generation: idle.generation};
  native.getWidgetSnapshot
    .mockResolvedValueOnce(idle)
    .mockResolvedValueOnce(live);
  await click('CONNECT_LAST', data);
  expect(native.connectReadOnly).toHaveBeenCalledWith(id);
  expect(latest().snapshot).toBe(live);
  expect(native.openControlApp).not.toHaveBeenCalled();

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

test('a failed connection can be retried manually in the current generation', async () => {
  const {native, click, latest} = fixture(idle);
  const failed = {...idle, generation: idle.generation + 1};
  native.getWidgetSnapshot
    .mockResolvedValueOnce(idle)
    .mockResolvedValueOnce(failed);
  native.getRememberedSelection
    .mockResolvedValueOnce({
      ownerEpoch: idle.ownerEpoch,
      generation: idle.generation,
      candidateId: id,
    })
    .mockResolvedValueOnce({
      ownerEpoch: failed.ownerEpoch,
      generation: failed.generation,
      candidateId: id,
    });
  const connectReadOnly = jest.fn(async () => ({
    ok: false,
    error: {code: 'timeout'},
  }));
  NativeModules.LibertyControl.connectReadOnly = connectReadOnly;
  await click('CONNECT_LAST', {
    id,
    epoch: idle.ownerEpoch,
    generation: idle.generation,
  });
  expect(connectReadOnly).toHaveBeenCalledTimes(1);
  expect(native.openControlApp).not.toHaveBeenCalled();
  expect(latest()).toMatchObject({
    snapshot: failed,
    notice: 'connectFailed',
    remembered: id,
  });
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
  if (typeof element.type === 'function')
    return widgetElements(element.type(element.props), type);
  return [
    ...(element.type === type ? [element.props] : []),
    ...widgetElements(element.props.children, type),
  ];
}
function widgetTexts(tree: unknown): Record<string, unknown>[] {
  return widgetElements(tree, 'TextWidget');
}

const links = (tree: unknown) =>
  widgetElements(tree, 'FlexWidget').filter(
    ({clickAction, clickActionData}) =>
      clickAction === 'OPEN_URI' &&
      (clickActionData as {uri?: string})?.uri ===
        'libertycontrol://multipoint',
  );

test('uses one Multipoint link containing only connected names at any height', () => {
  const snapshot = {
    ...live,
    multipoint: {
      ...live.multipoint,
      hosts: {
        observedAtMs: 1,
        value: [
          target,
          secondary,
          phone,
          {id: 'unknown' as HostId, label: 'Unknown'},
          {id: 'unnamed' as HostId, label: null, connected: true},
        ],
      },
    },
  };
  for (const height of [128, 245]) {
    const [row, ...extra] = links(LibertyWidget({snapshot, height}));
    expect(extra).toHaveLength(0);
    expect(row.clickActionData).toEqual({uri: 'libertycontrol://multipoint'});
    expect(row.accessibilityLabel).toBe('Multipoint: Phone, Desktop');
    expect(widgetTexts(row.children)).toHaveLength(0);
    const names = widgetTexts(LibertyWidget({snapshot, height})).find(
      ({text}) => text === 'Phone, Desktop',
    );
    expect(names).toMatchObject({
      maxLines: 1,
      truncate: 'END',
    });
    expect(names?.clickAction).toBeUndefined();
    expect(widgetElements(row.children, 'ImageWidget')).toMatchObject([
      {imageWidth: 18, imageHeight: 18},
    ]);
  }
});

test('keeps the right arrow but no visible names for empty or unknown hosts', () => {
  for (const [hosts, label] of [
    [null, /Список невідомий|List unknown/],
    [
      {observedAtMs: 1, value: [target]},
      /Немає підключених пристроїв|No named connected devices/,
    ],
  ] as const) {
    const snapshot: Snapshot = {
      ...live,
      multipoint: {
        ...live.multipoint,
        hosts: hosts && {...hosts, value: [...hosts.value]},
      },
    };
    const [row, ...extra] = links(LibertyWidget({snapshot, height: 128}));
    expect(extra).toHaveLength(0);
    expect(row.accessibilityLabel).toMatch(label);
    expect(widgetTexts(row.children)).toHaveLength(0);
    expect(widgetElements(row.children, 'ImageWidget')).toHaveLength(1);
  }
});

test('uses ordered icon buttons and disables mode taps until confirmed', () => {
  const snapshot: Snapshot = {
    ...live,
    ambient: {value: 'normal', observedAtMs: 1},
  };
  function controls(state: Snapshot) {
    return widgetElements(
      LibertyWidget({snapshot: state, height: 128}),
      'FlexWidget',
    ).filter(
      ({clickActionData}) =>
        clickActionData &&
        typeof clickActionData === 'object' &&
        'target' in clickActionData,
    );
  }
  expect(controls(snapshot)).toMatchObject([
    {
      clickActionData: {target: 'anc'},
      clickAction: 'MODE',
      style: {width: 48, height: 48},
    },
    {
      clickActionData: {target: 'normal'},
      clickAction: undefined,
      style: {backgroundColor: '#86efac'},
    },
    {clickActionData: {target: 'transparency'}, clickAction: 'MODE'},
  ]);
  expect(
    controls({...snapshot, awaitingMode: 'anc'}).every(
      ({clickAction}) => !clickAction,
    ),
  ).toBe(true);
  expect(
    controls({...snapshot, modeIoBusy: true}).every(
      ({clickAction}) => !clickAction,
    ),
  ).toBe(true);
  expect(
    controls({...snapshot, channel: {...snapshot.channel, phase: 'ready'}}),
  ).toHaveLength(3);
  expect(
    controls({
      ...snapshot,
      channel: {...snapshot.channel, phase: 'ready'},
    }).every(({clickAction}) => !clickAction),
  ).toBe(true);
});

test('shares the app battery values, shows the case track, and announces the readings', () => {
  const snapshot: Snapshot = {
    ...live,
    battery: {
      observedAtMs: 1,
      value: {
        left: {scale: 'percent', value: 50},
        right: {scale: 'steps', value: 1, max: 4},
        case: null,
      },
    },
  };
  const tree = LibertyWidget({snapshot});
  expect(tree.props.accessibilityLabel).toMatch(
    /50%.*25%.*(?:невідомий|unknown)/,
  );
  expect(widgetTexts(tree).map(({text}) => text)).toEqual(
    expect.arrayContaining(['L', '50%', 'R', '≈25%', '—']),
  );
  const boxes = widgetElements(tree, 'FlexWidget').map(({style}) => style);
  expect(boxes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        borderColor: '#86efac',
        borderWidth: 1,
        width: 48,
        height: 4,
      }),
      expect.objectContaining({
        width: 24,
        height: 4,
        backgroundColor: '#4ade80',
      }),
      expect.objectContaining({
        width: 12,
        height: 4,
        backgroundColor: '#4ade80',
      }),
    ]),
  );
  expect(widgetElements(tree, 'SvgWidget').at(-1)?.svg).toContain(
    'm3.3 7 8.7 5 8.7-5',
  );
});

test('pins the header and modes above an expanding spacer and the battery and hosts below it', () => {
  const snapshot: Snapshot = {
    ...live,
    channel: {...live.channel, deviceName: 'Long Liberty label'},
  };
  const tree = LibertyWidget({snapshot, width: 268, height: 245});
  const [header, modes, spacer, battery, hosts] = tree.props.children;
  expect(widgetTexts(header)).toMatchObject([
    {text: 'Long Liberty label', maxLines: 1, truncate: 'END'},
  ]);
  expect(
    widgetElements(header, 'FlexWidget').find(
      ({clickAction}) => clickAction === 'OPEN_URI',
    ),
  ).toMatchObject({clickActionData: {uri: 'libertycontrol://headphones'}});
  expect(
    widgetElements(modes, 'FlexWidget').filter(
      ({clickAction}) => clickAction === 'MODE',
    ),
  ).toHaveLength(3);
  expect(widgetElements(modes, 'SvgWidget')).toMatchObject(
    Array.from({length: 3}, () => ({style: {width: 64, height: 64}})),
  );
  expect(modes.props.style.height).toBe(80);
  expect(spacer.props.style).toMatchObject({height: 0, flex: 1});
  expect(widgetTexts(battery).map(({text}) => text)).toContain('L');
  expect(links(hosts)).toHaveLength(1);
  expect(widgetTexts(LibertyWidget({snapshot: live}))[0].text).toBe(
    'Liberty 5',
  );
});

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
  expect(settings).toHaveLength(0);

  const withoutRemembered = LibertyWidget({snapshot: idle, height: 245});
  const openTexts = widgetTexts(withoutRemembered);
  expect(openTexts).toHaveLength(1);
  expect(openTexts[0]).toMatchObject({
    clickAction: 'OPEN_URI',
    clickActionData: {uri: 'libertycontrol://headphones'},
  });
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
  expect(settings).toHaveLength(0);
});
