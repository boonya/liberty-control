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

const candidate = {id: 'opaque-earbuds' as CandidateId, label: 'Liberty 5'};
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

async function selectCandidate() {
  fireEvent.press(await screen.findByRole('button', {name: candidate.label}));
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

test('permission starts unrequested, can be denied and retried, and never auto-connects', async () => {
  const unknown: Snapshot = {
    ...initial,
    bluetooth: {permission: 'unknown', adapter: 'unknown'},
  };
  const fake = fakePort(unknown);
  fake.port.requestBluetoothPermission
    .mockImplementationOnce(async () => {
      fake.setCurrent({
        ...unknown,
        revision: 1,
        bluetooth: {...unknown.bluetooth, permission: 'denied'},
      });
    })
    .mockImplementationOnce(async () => {
      fake.setCurrent({...initial, revision: 2});
    });

  render(<App port={fake.port} />);
  expect(button('Надати дозвіл Bluetooth')).toBeEnabled();
  expect(fake.port.requestBluetoothPermission).not.toHaveBeenCalled();
  expect(fake.port.bridge.listBondedCandidates).not.toHaveBeenCalled();
  await act(async () => press('Надати дозвіл Bluetooth'));
  expect(screen.getByText('Дозвіл Bluetooth відхилено.')).toBeTruthy();
  expect(fake.port.bridge.listBondedCandidates).not.toHaveBeenCalled();
  expect(button('Повторити запит дозволу')).toBeEnabled();
  await act(async () => press('Повторити запит дозволу'));
  press(candidate.label);
  expect(button('Підключити')).toBeEnabled();
  expect(fake.port.requestBluetoothPermission).toHaveBeenCalledTimes(2);
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
}, 15_000);

test('a current remembered selection offers Connect but never connects on its own', async () => {
  const fake = fakePort();
  const getRememberedSelection = jest.fn(async () => ({
    ownerEpoch: initial.ownerEpoch,
    generation: initial.generation,
    candidateId: candidate.id,
  }));
  render(<App port={{...fake.port, getRememberedSelection}} />);
  expect(await screen.findByRole('button', {name: 'Підключити'})).toBeEnabled();
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();

  // A stale supplement from the prior epoch cannot preselect the new list.
  await act(async () => fake.emit({...initial, ownerEpoch: 'owner-b'}));
  expect(button(candidate.label)).toBeEnabled();
  expect(screen.queryByRole('button', {name: 'Підключити'})).toBeNull();
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
});

test('blocked permission opens app settings and reloads on foreground', async () => {
  const foreground = simulateForeground();
  const fake = fakePort({
    ...initial,
    bluetooth: {...initial.bluetooth, permission: 'blocked'},
  });
  render(<App port={fake.port} />);
  expect(screen.getByText('Дозвіл Bluetooth заблоковано.')).toBeTruthy();
  await act(async () => press('Налаштування застосунку'));
  expect(fake.port.openAppSettings).toHaveBeenCalledTimes(1);
  expect(fake.port.requestBluetoothPermission).not.toHaveBeenCalled();
  expect(fake.port.bridge.listBondedCandidates).not.toHaveBeenCalled();

  fake.setCurrent({...initial, generation: 1, revision: 1});
  await foreground();
  expect(button(candidate.label)).toBeEnabled();
  expect(fake.port.bridge.listBondedCandidates).toHaveBeenCalledTimes(1);
});

test('Bluetooth off and a genuinely empty bonded list offer Bluetooth settings', async () => {
  const foreground = simulateForeground();
  const fake = fakePort({
    ...initial,
    bluetooth: {...initial.bluetooth, adapter: 'off'},
  });
  fake.setCandidates([]);
  render(<App port={fake.port} />);
  expect(screen.getByText('Bluetooth вимкнено.')).toBeTruthy();
  await act(async () => press('Налаштування Bluetooth'));
  expect(fake.port.openBluetoothSettings).toHaveBeenCalledTimes(1);
  expect(fake.port.bridge.listBondedCandidates).not.toHaveBeenCalled();

  fake.setCurrent({...initial, revision: 1});
  await foreground();
  expect(screen.getByText('Немає сполучених пристроїв.')).toBeTruthy();
  await act(async () => press('Налаштування Bluetooth'));
  expect(fake.port.openBluetoothSettings).toHaveBeenCalledTimes(2);
  fake.setCandidates([candidate]);
  await foreground();
  expect(button(candidate.label)).toBeEnabled();
});

test('matching connection progress comes from snapshots; validation failure permits retry', async () => {
  const fake = fakePort();
  const connecting = deferred<Result<Snapshot>>();
  fake.port.bridge.connect.mockReturnValueOnce(connecting.promise);
  render(<App port={fake.port} />);
  await selectCandidate();
  press('Підключити');
  expect(fake.port.bridge.connect).toHaveBeenCalledWith(candidate.id);

  const active = {...ready, profile: null, revision: 1};
  await act(async () =>
    fake.emit({...active, channel: {...active.channel, phase: 'connecting'}}),
  );
  expect(screen.getByText('Підключення…')).toBeTruthy();
  await act(async () =>
    fake.emit({
      ...active,
      revision: 2,
      channel: {...active.channel, phase: 'validating'},
    }),
  );
  expect(screen.getByText('Перевірка профілю…')).toBeTruthy();
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();

  const error = {code: 'profileUnverified', operation: 'connect'} as const;
  await act(async () => {
    fake.emit({
      ...initial,
      generation: 2,
      revision: 3,
      channel: {...initial.channel, error},
    });
    connecting.resolve({ok: false, error});
  });
  expect(screen.getByText('Профіль A3957 не підтверджено.')).toBeTruthy();
  await act(async () => press('Спробувати підключитися ще раз'));
  expect(fake.port.bridge.connect).toHaveBeenCalledTimes(2);
  expect(
    screen.getByText('Час очікування з’єднання або відповіді минув.'),
  ).toBeTruthy();
});

test('displays only validated observations and shows estimated percentages and unknown values', async () => {
  const fake = fakePort({...ready, profile: null});
  render(<App port={fake.port} />);
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();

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
  expect(button('Звичайний')).toBeDisabled();
  expect(screen.queryByText('Multipoint: Невідомо')).toBeNull();
  expect(screen.queryByText('Пристрої Multipoint: Невідомо')).toBeNull();

  await act(async () =>
    fake.emit({
      ...initial,
      generation: 2,
      revision: 5,
      bluetooth: {...initial.bluetooth, adapter: 'off'},
    }),
  );
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();
  expect(screen.queryByText('Правий навушник: 0%')).toBeNull();
});

test('late connect cannot restore ready after disconnect preempts it', async () => {
  const fake = fakePort();
  const connecting = deferred<Result<Snapshot>>();
  fake.port.bridge.connect.mockReturnValueOnce(connecting.promise);
  fake.port.bridge.disconnectControl.mockImplementationOnce(async () => {
    const idle = {...initial, generation: 2, revision: 4};
    // Update the owner backing list reads without emitting an event, so the
    // disconnect reply itself must move the UI to the new generation.
    fake.setCurrent(idle);
    return {ok: true, value: idle};
  });
  render(<App port={fake.port} />);
  await selectCandidate();
  press('Підключити');
  await act(async () =>
    fake.emit({
      ...ready,
      profile: null,
      revision: 1,
      channel: {...ready.channel, phase: 'connecting'},
    }),
  );
  await act(async () => press('Відключити керування'));
  expect(button('Підключити')).toBeEnabled();
  await act(async () => connecting.resolve({ok: true, value: ready}));

  expect(fake.port.bridge.disconnectControl).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();
  expect(button('Підключити')).toBeEnabled();
});

test('new owner retires the old epoch and ignores late read, list and events', async () => {
  const fake = fakePort(ready);
  const oldList = deferred<Result<BondedCandidates>>();
  const oldRead = deferred<Snapshot>();
  fake.port.bridge.getSnapshot.mockReturnValueOnce(oldRead.promise);
  const {unmount} = render(<App port={fake.port} />);
  openPicker();
  // Initial reconciliation gates listing until the read settles. Start a list
  // under the next revision of owner A, then supersede it with owner B.
  fake.port.bridge.listBondedCandidates.mockReturnValueOnce(oldList.promise);
  await act(async () =>
    oldRead.resolve({...initial, generation: 1, revision: 2}),
  );
  expect(fake.port.bridge.listBondedCandidates).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('header', {name: 'Вибір навушників'})).toBeTruthy();
  expect(button('Назад')).toBeEnabled();

  fake.setCandidates([]);
  await act(async () => fake.emit({...initial, ownerEpoch: 'owner-b'}));
  expect(screen.getByText('Немає сполучених пристроїв.')).toBeTruthy();
  await act(async () => {
    oldList.resolve({
      ok: true,
      value: {ownerEpoch: 'owner-a', generation: 1, candidates: [candidate]},
    });
    fake.emit({...ready, revision: 10});
  });
  expect(screen.getByText('Немає сполучених пристроїв.')).toBeTruthy();
  expect(screen.queryByRole('button', {name: candidate.label})).toBeNull();
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();
  unmount();
  expect(fake.listenerCount()).toBe(0);
});

test('explicit live read-only action shows observations, not Ready or Refresh, and clears on disconnect', async () => {
  const fake = fakePort();
  const live: Snapshot = {
    ...ready,
    channel: {...ready.channel, phase: 'readOnlyObserved'},
    profile: null,
    battery: {
      value: {
        left: {scale: 'steps', value: 3, max: 9},
        right: null,
        case: null,
      },
      observedAtMs: 42,
    },
  };
  const connectReadOnly = jest.fn(
    async (_id: CandidateId): Promise<Result<Snapshot>> => {
      fake.emit(live);
      return {ok: true, value: live};
    },
  );
  const port = {...fake.port, bridge: {...fake.port.bridge, connectReadOnly}};
  fake.port.bridge.disconnectControl.mockImplementationOnce(async () => {
    const idle = {...initial, generation: 2, revision: 4};
    fake.emit(idle);
    return {ok: true, value: idle};
  });

  render(<App port={port} />);
  await selectCandidate();
  expect(connectReadOnly).not.toHaveBeenCalled();
  await act(async () => press('Підключити (експериментально)'));
  expect(connectReadOnly).toHaveBeenCalledWith(candidate.id);
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
  expect(screen.getByRole('header', {name: candidate.label})).toBeTruthy();
  expect(screen.getByText('≈33%')).toBeTruthy();
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();
  expect(screen.queryByRole('button', {name: 'Оновити стан'})).toBeNull();
  openPicker();
  await act(async () => press('Відключити'));
  expect(screen.getByRole('header', {name: 'Вибір навушників'})).toBeTruthy();
  expect(screen.queryByRole('button', {name: 'Назад'})).toBeNull();
  expect(screen.queryByText('≈33%')).toBeNull();
});

test('offline history connects explicitly and opens the named connected screen', async () => {
  const fake = fakePort();
  const live: Snapshot = {
    ...initial,
    generation: 1,
    revision: 1,
    channel: {
      phase: 'readOnlyObserved',
      candidateId: candidate.id,
      error: null,
    },
  };
  const connectReadOnly = jest.fn(async () => ({
    ok: true as const,
    value: live,
  }));
  fake.port.bridge.listBondedCandidates.mockResolvedValueOnce({
    ok: true,
    value: {
      ownerEpoch: initial.ownerEpoch,
      generation: 0,
      candidates: [candidate],
      history: [candidate.id],
    },
  });
  render(
    <App
      port={{...fake.port, bridge: {...fake.port.bridge, connectReadOnly}}}
    />,
  );
  const settings = await screen.findByRole('button', {
    name: 'Налаштування Bluetooth',
  });
  await act(async () => fireEvent.press(settings));
  expect(fake.port.openBluetoothSettings).toHaveBeenCalledTimes(1);
  const last = await screen.findByRole('button', {
    name: `Підключити: ${candidate.label}`,
  });
  expect(connectReadOnly).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(last));
  expect(connectReadOnly).toHaveBeenCalledWith(candidate.id);
  expect(
    await screen.findByRole('header', {name: candidate.label}),
  ).toBeTruthy();
  expect(screen.queryByText('Попередні підключення')).toBeNull();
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
  const heading = await screen.findByRole('header', {name: longName});
  expect(heading).toHaveProp('numberOfLines', 1);
  expect(heading).toHaveProp('ellipsizeMode', 'tail');
  expect(heading).toHaveStyle({flex: 1});
  openPicker();
  expect(screen.getByRole('header', {name: 'Вибір навушників'})).toBeTruthy();
  await act(async () => fake.emit({...ready, revision: 4}));
  expect(button('Назад')).toBeEnabled();
  expect(screen.queryByText(/SDP|RFCOMM|Порівняння режимів/)).toBeNull();
  press('Назад');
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
  expect(screen.getByRole('header', {name: 'Вибір навушників'})).toBeTruthy();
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
  expect(screen.getByRole('header', {name: 'Вибір навушників'})).toBeTruthy();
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
  expect(screen.getByRole('header', {name: 'Вибір навушників'})).toBeTruthy();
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
