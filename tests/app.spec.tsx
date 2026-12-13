import React from 'react';
import {
  Alert,
  AppState,
  BackHandler,
  Linking,
  type AppStateStatus,
} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import App from '@/app';
import type {
  BondedCandidates,
  CandidateId,
  HostId,
  LibertyControlUiPort,
  Result,
  Snapshot,
} from '@/shared/liberty-control-bridge';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

afterEach(() => {
  jest.restoreAllMocks();
});

const candidate = {
  id: 'opaque-earbuds' as CandidateId,
  label: 'Liberty 5',
  displayAddress: 'AA:BB:CC:DD:EE:FF',
};
const second = {
  id: 'opaque-second' as CandidateId,
  label: 'Liberty 5 (2)',
  displayAddress: 'AA:BB:CC:DD:EE:01',
};
const initial: Snapshot = {
  ownerEpoch: 'owner-a',
  generation: 0,
  revision: 0,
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

const ready: Snapshot = {
  ...initial,
  generation: 1,
  revision: 3,
  channel: {phase: 'ready', candidateId: candidate.id, error: null},
  profile: {model: 'A3957', validatedAtMs: 42},
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return {promise, resolve};
}

function fakePort(first: Snapshot = initial, announce = true) {
  let current = first;
  let candidates = [candidate];
  let history: CandidateId[] = [];
  const listeners = new Set<(s: Snapshot) => void>();
  const port = {
    bridge: {
      getSnapshot: jest.fn(async () => current),
      observeSnapshot: jest.fn((listener: (s: Snapshot) => void) => {
        listeners.add(listener);
        if (announce) listener(current);
        return () => listeners.delete(listener);
      }),
      listBondedCandidates: jest.fn(
        async (): Promise<Result<BondedCandidates>> => ({
          ok: true,
          value: {
            ownerEpoch: current.ownerEpoch,
            generation: current.generation,
            candidates,
            history,
          },
        }),
      ),
      connect: jest.fn(
        async (_id: CandidateId): Promise<Result<Snapshot>> => ({
          ok: false,
          error: {code: 'timeout', operation: 'connect'},
        }),
      ),
      disconnectControl: jest.fn(
        async (): Promise<Result<Snapshot>> => ({
          ok: true,
          value: current,
        }),
      ),
      refresh: jest.fn(
        async (): Promise<Result<Snapshot>> => ({
          ok: true,
          value: current,
        }),
      ),
    },
    requestBluetoothPermission: jest.fn(async () => {}),
    openAppSettings: jest.fn(async () => {}),
    openBluetoothSettings: jest.fn(async () => {}),
  } satisfies LibertyControlUiPort;

  return {
    port,
    emit(next: Snapshot) {
      current = next;
      listeners.forEach((listener) => listener(next));
    },
    setCurrent(next: Snapshot) {
      current = next;
    },
    setCandidates(next: typeof candidates) {
      candidates = next;
    },
    setHistory(next: CandidateId[]) {
      history = next;
    },
    listenerCount: () => listeners.size,
  };
}

function button(name: string) {
  return screen.getByRole('button', {name});
}

function press(name: string) {
  fireEvent.press(button(name));
}

function openPicker() {
  press('Вибрати навушники');
}

function simulateForeground() {
  let notify: (next: AppStateStatus) => void = () => {
    throw new Error('No AppState listener');
  };
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      notify = listener;
      return {remove: jest.fn()};
    });
  return async () => {
    await act(async () => {
      notify('background');
      notify('active');
    });
  };
}

const add = () => press('Додати навушники');
const device = (name = candidate.label) =>
  screen.findByRole('button', {
    name: new RegExp(`^${name.replaceAll(/[()]/g, '\\$&')},`),
  });
const heading = (name: string) => screen.getByRole('header', {name});
const liveSnapshot = (
  id = candidate.id,
  generation = 1,
  revision = 3,
): Snapshot => ({
  ...initial,
  generation,
  revision,
  channel: {phase: 'readOnlyObserved', candidateId: id, error: null},
});

test('permission is requested only from the add screen and the bonded list appears after retry', async () => {
  const unknown: Snapshot = {
    ...initial,
    bluetooth: {permission: 'unknown', adapter: 'unknown'},
  };
  const fake = fakePort(unknown);
  fake.port.requestBluetoothPermission
    .mockImplementationOnce(async () =>
      fake.setCurrent({
        ...unknown,
        revision: 1,
        bluetooth: {...unknown.bluetooth, permission: 'denied'},
      }),
    )
    .mockImplementationOnce(async () =>
      fake.setCurrent({...initial, revision: 2}),
    );
  render(<App port={fake.port} />);
  expect(heading('Liberty Control')).toBeTruthy();
  expect(fake.port.requestBluetoothPermission).not.toHaveBeenCalled();
  add();
  expect(heading('Додати навушники')).toBeTruthy();
  expect(fake.port.bridge.listBondedCandidates).not.toHaveBeenCalled();
  await act(async () => press('Надати дозвіл Bluetooth'));
  expect(screen.getByText('Дозвіл Bluetooth відхилено.')).toBeTruthy();
  await act(async () => press('Повторити запит дозволу'));
  expect(await device()).toBeEnabled();
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
});

test('only still-bonded history is shown in recency order with MACs; add row is last', async () => {
  const fake = fakePort();
  fake.setCandidates([candidate, second]);
  fake.setHistory([
    second.id,
    'missing' as CandidateId,
    candidate.id,
    second.id,
  ]);
  render(<App port={fake.port} />);
  await device();
  expect(
    screen.getAllByRole('button').map((row) => row.props.accessibilityLabel),
  ).toEqual([
    'Інформація',
    `${second.label}, ${second.displayAddress}`,
    `${candidate.label}, ${candidate.displayAddress}`,
    'Додати навушники',
  ]);
  expect(screen.getByText(candidate.displayAddress)).toBeTruthy();
  add();
  expect(screen.getByText('Немає нових сполучених пристроїв.')).toBeTruthy();
  press('Назад');
  expect(heading('Liberty Control')).toBeTruthy();
});

test('settings and returning from Android update the add list', async () => {
  const foreground = simulateForeground();
  const fake = fakePort({
    ...initial,
    bluetooth: {...initial.bluetooth, permission: 'blocked'},
  });
  fake.setCandidates([]);
  render(<App port={fake.port} />);
  add();
  await act(async () => press('Налаштування застосунку'));
  expect(fake.port.openAppSettings).toHaveBeenCalledTimes(1);
  fake.setCurrent({
    ...initial,
    revision: 1,
    bluetooth: {...initial.bluetooth, adapter: 'off'},
  });
  await foreground();
  expect(screen.getByText('Bluetooth вимкнено.')).toBeTruthy();
  await act(async () => press('Налаштування Bluetooth'));
  expect(fake.port.openBluetoothSettings).toHaveBeenCalledTimes(1);
  fake.setCurrent({...initial, revision: 2});
  await foreground();
  expect(screen.getByText('Немає нових сполучених пристроїв.')).toBeTruthy();
  fake.setCandidates([candidate]);
  await foreground();
  expect(await device()).toBeEnabled();
});

test('new device is added only after success, and the active row reopens without another connection', async () => {
  const fake = fakePort();
  const connecting = deferred<Result<Snapshot>>();
  const connectReadOnly = jest.fn((_id: CandidateId) => connecting.promise);
  render(
    <App
      port={{...fake.port, bridge: {...fake.port.bridge, connectReadOnly}}}
    />,
  );
  add();
  const row = await device();
  fireEvent.press(row);
  fireEvent.press(row);
  expect(connectReadOnly).toHaveBeenCalledTimes(1);
  expect(connectReadOnly).toHaveBeenCalledWith(candidate.id);
  expect(heading('Додати навушники')).toBeTruthy();
  await act(async () => {
    fake.emit({
      ...initial,
      generation: 1,
      revision: 1,
      channel: {phase: 'connecting', candidateId: candidate.id, error: null},
    });
    fake.setHistory([candidate.id]);
    fake.emit(liveSnapshot());
    connecting.resolve({ok: true, value: liveSnapshot()});
  });
  expect(heading(candidate.label)).toBeTruthy();
  openPicker();
  const known = await device();
  expect(known).toBeSelected();
  fireEvent.press(known);
  expect(heading(candidate.label)).toBeTruthy();
  expect(connectReadOnly).toHaveBeenCalledTimes(1);
});

test('failed add remains in add, surfaces the reason, and does not add a history row', async () => {
  const fake = fakePort();
  fake.port.bridge.connect.mockResolvedValue({
    ok: false,
    error: {code: 'incompatibleProfile', operation: 'connect'},
  });
  render(<App port={fake.port} />);
  add();
  const row = await device();
  await act(async () => fireEvent.press(row));
  expect(
    screen.getByText('Пристрій не сумісний із профілем A3957.'),
  ).toBeTruthy();
  expect(row).toBeEnabled();
  press('Назад');
  expect(heading('Liberty Control')).toBeTruthy();
  expect(screen.queryByText(candidate.label)).toBeNull();
});

test('displays validated charge and returns to the list when access is lost', async () => {
  const fake = fakePort({...ready, profile: null});
  render(<App port={fake.port} />);
  expect(heading('Liberty Control')).toBeTruthy();
  await act(async () =>
    fake.emit({
      ...ready,
      revision: 4,
      battery: {
        value: {
          left: {scale: 'steps', value: 3, max: 5},
          right: {scale: 'percent', value: 0},
          case: null,
        },
        observedAtMs: 42,
      },
    }),
  );
  expect(button('Multipoint')).toBeDisabled();
  expect(screen.getByLabelText('Лівий навушник: приблизно 60%')).toBeTruthy();
  expect(screen.getByLabelText('Правий навушник: 0%')).toBeTruthy();
  expect(screen.getByLabelText('Кейс: заряд невідомий')).toBeTruthy();
  await act(async () =>
    fake.emit({
      ...initial,
      generation: 2,
      revision: 5,
      bluetooth: {...initial.bluetooth, adapter: 'off'},
    }),
  );
  expect(heading('Liberty Control')).toBeTruthy();
  expect(screen.queryByLabelText('Правий навушник: 0%')).toBeNull();
});

test('replacing known headphones waits for the current channel to close and supports cancellation', async () => {
  const fake = fakePort(liveSnapshot());
  fake.setCandidates([candidate, second]);
  fake.setHistory([candidate.id, second.id]);
  const closing = deferred<Result<Snapshot>>();
  fake.port.bridge.disconnectControl.mockReturnValueOnce(closing.promise);
  const connectReadOnly = jest.fn(
    async (_id: CandidateId): Promise<Result<Snapshot>> => {
      const connected = liveSnapshot(second.id, 3, 7);
      fake.setHistory([second.id, candidate.id]);
      fake.emit(connected);
      return {ok: true, value: connected};
    },
  );
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  render(
    <App
      port={{...fake.port, bridge: {...fake.port.bridge, connectReadOnly}}}
    />,
  );
  openPicker();
  const target = await device(second.label);
  fireEvent.press(target);
  expect(alert.mock.lastCall?.[1]).toContain(candidate.label);
  expect(alert.mock.lastCall?.[1]).toContain(second.label);
  await act(async () => alert.mock.lastCall?.[2]?.[0].onPress?.());
  expect(fake.port.bridge.disconnectControl).not.toHaveBeenCalled();
  fireEvent.press(target);
  await act(async () => alert.mock.lastCall?.[2]?.[1].onPress?.());
  expect(fake.port.bridge.disconnectControl).toHaveBeenCalledTimes(1);
  expect(connectReadOnly).not.toHaveBeenCalled();
  await act(async () => {
    const idle = {...initial, generation: 2, revision: 6};
    fake.emit(idle);
    closing.resolve({ok: true, value: idle});
  });
  expect(connectReadOnly).toHaveBeenCalledTimes(1);
  expect(connectReadOnly).toHaveBeenCalledWith(second.id);
  expect(heading(second.label)).toBeTruthy();
});

test('replacement stops when the target disappears after closing', async () => {
  const fake = fakePort(liveSnapshot());
  fake.setCandidates([candidate, second]);
  fake.setHistory([candidate.id]);
  fake.port.bridge.disconnectControl.mockImplementationOnce(async () => {
    const idle = {...initial, generation: 2, revision: 6};
    fake.setCandidates([candidate]);
    fake.emit(idle);
    return {ok: true, value: idle};
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  render(<App port={fake.port} />);
  openPicker();
  add();
  fireEvent.press(await device(second.label));
  await act(async () => alert.mock.lastCall?.[2]?.[1].onPress?.());
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
  expect(heading('Додати навушники')).toBeTruthy();
  expect(
    screen.getByText(/Не вдалося підключити вибраний пристрій/),
  ).toBeTruthy();
});

test('connected header keeps the list reachable without wrapping the device name', async () => {
  const longName =
    'Навушники з дуже довгою назвою, яка не вміщується в один рядок';
  const fake = fakePort(ready);
  fake.setCandidates([{...candidate, label: longName}]);
  const lookupSdpServices = jest.fn();
  const modeDiagnostic = jest.fn();
  const subscribe = jest.spyOn(BackHandler, 'addEventListener');
  render(
    <App
      port={{
        ...fake.port,
        lookupSdpServices,
        bridge: {...fake.port.bridge, modeDiagnostic},
      }}
    />,
  );
  const deviceHeading = await screen.findByRole('header', {name: longName});
  expect(deviceHeading).toHaveProp('numberOfLines', 1);
  expect(deviceHeading).toHaveProp('ellipsizeMode', 'tail');
  expect(deviceHeading).toHaveStyle({flex: 1});
  openPicker();
  expect(heading('Liberty Control')).toBeTruthy();
  await act(async () => fake.emit({...ready, revision: 4}));
  expect(button('Інформація')).toBeEnabled();
  expect(screen.queryByText(/SDP|RFCOMM|Порівняння режимів/)).toBeNull();
  const firstBack = subscribe.mock.lastCall?.[1];
  await act(async () => firstBack?.({type: 'hardwareBackPress', timeStamp: 0}));
  expect(screen.getByRole('header', {name: longName})).toBeTruthy();
  openPicker();
  const back = subscribe.mock.lastCall?.[1];
  await act(async () =>
    expect(back?.({type: 'hardwareBackPress', timeStamp: 1})).toBe(true),
  );
  expect(screen.getByRole('header', {name: longName})).toBeTruthy();
  expect(lookupSdpServices).not.toHaveBeenCalled();
  expect(modeDiagnostic).not.toHaveBeenCalled();
});

test('app Multipoint lists the marked phone first and confirms the specific secondary swap', async () => {
  const phone = {
    id: 'p' as HostId,
    label: 'Zulu phone',
    connected: true,
    thisPhone: true,
  };
  const secondary = {id: 's' as HostId, label: 'Bee desktop', connected: true};
  const target = {id: 't' as HostId, label: 'Apple laptop', connected: false};
  const live: Snapshot = {
    ...initial,
    generation: 1,
    revision: 1,
    channel: {
      phase: 'readOnlyObserved',
      candidateId: candidate.id,
      error: null,
    },
    multipoint: {
      capability: 'supported',
      enabled: {value: true, observedAtMs: 1},
      hostsCapability: 'supported',
      hosts: {value: [secondary, target, phone], observedAtMs: 1},
    },
  };
  const fake = fakePort(live);
  const setHostConnection = jest.fn(async () => true);
  const refreshHosts = jest.fn(async () => true);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  render(
    <App
      port={{
        ...fake.port,
        bridge: {...fake.port.bridge, refreshHosts, setHostConnection},
      }}
    />,
  );
  await act(async () => press('Multipoint'));
  expect(
    screen
      .getAllByText(/^(Zulu phone|Apple laptop|Bee desktop)$/)
      .map((row) => row.props.children),
  ).toEqual(['Zulu phone', 'Apple laptop', 'Bee desktop']);
  expect(screen.queryByRole('switch', {name: 'Zulu phone'})).toBeNull();
  press('Цей телефон');
  expect(alert.mock.lastCall?.[1]).toContain('захищено');
  const toggle = screen.getByRole('switch', {
    name: 'Apple laptop',
    checked: false,
    disabled: false,
  });
  fireEvent.press(toggle);
  expect(setHostConnection).not.toHaveBeenCalled();
  expect(alert.mock.lastCall?.[1]).toContain('Bee desktop');
  await act(async () => alert.mock.lastCall?.[2]?.[0].onPress?.());
  expect(setHostConnection).not.toHaveBeenCalled();
  fireEvent.press(toggle);
  await act(async () => alert.mock.lastCall?.[2]?.[1].onPress?.());
  expect(setHostConnection).toHaveBeenCalledTimes(1);
  expect(setHostConnection).toHaveBeenCalledWith(
    live.ownerEpoch,
    live.generation,
    target.id,
    true,
    secondary.id,
  );
  expect(
    screen.getByRole('switch', {name: 'Apple laptop', checked: false}),
  ).toBeTruthy();
  await act(async () =>
    fake.emit({
      ...live,
      revision: 2,
      multipoint: {
        ...live.multipoint,
        hosts: {
          observedAtMs: 2,
          value: [
            phone,
            {...secondary, connected: false},
            {...target, connected: true},
          ],
        },
      },
    }),
  );
  expect(
    screen.getByRole('switch', {name: 'Apple laptop', checked: true}),
  ).toBeTruthy();
  press('Назад');
  expect(screen.queryByText('Apple laptop')).toBeNull();
});

test('Multipoint explains unprotected capacity and lets a connected row take over the pin', async () => {
  const phone = {id: 'p' as HostId, label: 'Zulu phone', connected: true};
  const desktop = {id: 'd' as HostId, label: 'Desktop', connected: true};
  const laptop = {id: 'l' as HostId, label: 'Laptop', connected: false};
  const unknown = {id: 'u' as HostId, label: 'Unknown'};
  const live: Snapshot = {
    ...initial,
    revision: 1,
    generation: 1,
    channel: {
      phase: 'readOnlyObserved',
      candidateId: candidate.id,
      error: null,
    },
    multipoint: {
      capability: 'supported',
      enabled: {value: true, observedAtMs: 1},
      hostsCapability: 'supported',
      hosts: {value: [phone, desktop, laptop], observedAtMs: 1},
    },
  };
  const fake = fakePort(live);
  const markThisPhone = jest.fn(async () => true);
  const setHostConnection = jest.fn(async () => true);
  const refreshHosts = jest.fn(async () => true);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const publish = async (
    revision: number,
    value: NonNullable<Snapshot['multipoint']['hosts']>['value'],
  ) =>
    act(async () =>
      fake.emit({
        ...live,
        revision,
        multipoint: {
          ...live.multipoint,
          hosts: {value, observedAtMs: revision},
        },
      }),
    );
  render(
    <App
      port={{
        ...fake.port,
        bridge: {
          ...fake.port.bridge,
          refreshHosts,
          markThisPhone,
          setHostConnection,
        },
      }}
    />,
  );
  await act(async () => press('Multipoint'));
  expect(screen.getByText(/спочатку від’єднайте/)).toBeTruthy();
  expect(
    screen.getByRole('switch', {name: 'Laptop', disabled: true}),
  ).toBeTruthy();
  fireEvent.press(
    screen.getByRole('switch', {
      name: 'Desktop',
      checked: true,
      disabled: false,
    }),
  );
  await publish(2, [phone, {...desktop, connected: false}, laptop]);
  await act(async () => alert.mock.lastCall?.[2]?.[1].onPress?.());
  expect(setHostConnection).not.toHaveBeenCalled();
  expect(
    screen.getByRole('switch', {name: 'Zulu phone', disabled: true}),
  ).toBeTruthy();
  expect(
    screen.getByRole('switch', {name: 'Laptop', disabled: false}),
  ).toBeTruthy();
  await publish(3, [{...phone, thisPhone: true}, desktop, laptop]);
  fireEvent(screen.getByText('Desktop'), 'longPress');
  expect(alert.mock.lastCall?.[1]).toContain(
    'Попередня позначка буде замінена',
  );
  await act(async () => alert.mock.lastCall?.[2]?.[0].onPress?.());
  expect(markThisPhone).not.toHaveBeenCalled();
  fireEvent(screen.getByText('Desktop'), 'longPress');
  await act(async () => alert.mock.lastCall?.[2]?.[1].onPress?.());
  expect(markThisPhone).toHaveBeenCalledWith(
    live.ownerEpoch,
    live.generation,
    desktop.id,
  );
  await publish(4, [phone, {...desktop, thisPhone: true}, laptop, unknown]);
  expect(screen.queryByRole('switch', {name: 'Desktop'})).toBeNull();
  expect(
    screen.getByRole('switch', {
      name: 'Unknown: стан невідомий',
      disabled: true,
    }),
  ).toBeTruthy();
});

test('cold widget link opens Multipoint once the first snapshot is available and leaves when access is lost', async () => {
  jest
    .spyOn(Linking, 'getInitialURL')
    .mockResolvedValue('libertycontrol://multipoint');
  const connected: Snapshot = {
    ...initial,
    generation: 1,
    revision: 1,
    channel: {
      phase: 'readOnlyObserved',
      candidateId: candidate.id,
      error: null,
    },
    multipoint: {
      ...initial.multipoint,
      hosts: {
        observedAtMs: 1,
        value: [{id: 'pc' as HostId, label: 'PC', connected: true}],
      },
    },
  };
  const fake = fakePort(connected, false);
  const first = deferred<Snapshot>();
  fake.port.bridge.getSnapshot.mockReturnValue(first.promise);
  const refreshHosts = jest.fn(async () => true);
  const setHostConnection = jest.fn(async () => true);
  render(
    <App
      port={{
        ...fake.port,
        bridge: {...fake.port.bridge, refreshHosts, setHostConnection},
      }}
    />,
  );
  expect(heading('Liberty Control')).toBeTruthy();
  expect(refreshHosts).not.toHaveBeenCalled();
  await act(async () => first.resolve(connected));
  expect(screen.getByRole('header', {name: 'Multipoint'})).toBeTruthy();
  expect(screen.getByText('PC')).toBeTruthy();
  expect(refreshHosts).toHaveBeenCalledWith(initial.ownerEpoch, 1);
  expect(setHostConnection).not.toHaveBeenCalled();
  await act(async () =>
    fake.emit({
      ...connected,
      revision: 2,
      multipoint: {...connected.multipoint, hostsCapability: 'unsupported'},
    }),
  );
  expect(button('Multipoint')).toBeDisabled();
  expect(screen.queryByText('PC')).toBeNull();
  await act(async () =>
    fake.emit({
      ...initial,
      revision: 3,
      generation: 2,
      bluetooth: {...initial.bluetooth, permission: 'denied'},
    }),
  );
  expect(heading('Liberty Control')).toBeTruthy();
  expect(screen.queryByRole('button', {name: 'Multipoint'})).toBeNull();
});

test('ignores a cold Multipoint link without access and does not replay it on connection', async () => {
  jest
    .spyOn(Linking, 'getInitialURL')
    .mockResolvedValue('libertycontrol://multipoint');
  const fake = fakePort({
    ...initial,
    bluetooth: {...initial.bluetooth, permission: 'denied'},
  });
  const refreshHosts = jest.fn(async () => true);
  render(
    <App port={{...fake.port, bridge: {...fake.port.bridge, refreshHosts}}} />,
  );
  await act(async () => {});
  expect(heading('Liberty Control')).toBeTruthy();
  await act(async () =>
    fake.emit({
      ...ready,
      profile: null,
      channel: {...ready.channel, phase: 'readOnlyObserved'},
    }),
  );
  expect(button('Multipoint')).toBeEnabled();
  expect(screen.queryByRole('header', {name: 'Multipoint'})).toBeNull();
  expect(refreshHosts).not.toHaveBeenCalled();
});

test('gear takes a warm app to connected headphones, or to the known list offline', async () => {
  const fake = fakePort(liveSnapshot());
  const refreshHosts = jest.fn(async () => true);
  const subscribe = jest.spyOn(Linking, 'addEventListener');
  render(
    <App port={{...fake.port, bridge: {...fake.port.bridge, refreshHosts}}} />,
  );
  const notify = subscribe.mock.lastCall![1];
  await act(async () => notify({url: 'libertycontrol://multipoint'}));
  expect(heading('Multipoint')).toBeTruthy();
  await act(async () => notify({url: 'libertycontrol://headphones'}));
  expect(heading(candidate.label)).toBeTruthy();
  await act(async () => fake.emit({...initial, generation: 2, revision: 6}));
  press('Інформація');
  expect(heading('Інформація')).toBeTruthy();
  await act(async () => notify({url: 'libertycontrol://headphones'}));
  expect(heading('Liberty Control')).toBeTruthy();
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
});

test('warm widget link handles only the exact destination and supports Android Back', async () => {
  const initialUrl = deferred<string | null>();
  jest.spyOn(Linking, 'getInitialURL').mockReturnValue(initialUrl.promise);
  const subscribe = jest.spyOn(Linking, 'addEventListener');
  let back: () => boolean | null | undefined = () => false;
  jest
    .spyOn(BackHandler, 'addEventListener')
    .mockImplementation((_event, handler) => {
      back = () => handler({type: 'hardwareBackPress', timeStamp: 1});
      return {remove: jest.fn()};
    });
  const fake = fakePort({
    ...ready,
    profile: null,
    channel: {...ready.channel, phase: 'readOnlyObserved'},
  });
  const refreshHosts = jest.fn(async () => true);
  const {unmount} = render(
    <App port={{...fake.port, bridge: {...fake.port.bridge, refreshHosts}}} />,
  );
  const notify = subscribe.mock.lastCall![1];
  const remove = jest.spyOn(subscribe.mock.results.at(-1)?.value, 'remove');
  await act(async () => notify({url: 'libertycontrol://multipoint?device=pc'}));
  expect(screen.queryByRole('header', {name: 'Multipoint'})).toBeNull();
  await act(async () => notify({url: 'libertycontrol://multipoint'}));
  expect(screen.getByRole('header', {name: 'Multipoint'})).toBeTruthy();
  await act(async () => {
    expect(back()).toBe(true);
  });
  await act(async () => initialUrl.resolve('libertycontrol://multipoint'));
  expect(screen.getByRole('header', {name: candidate.label})).toBeTruthy();
  unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});
