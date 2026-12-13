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
  SdpEvidence,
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

function fakePort(first: Snapshot = initial) {
  let current = first;
  let candidates = [candidate];
  const listeners = new Set<(s: Snapshot) => void>();
  const port = {
    bridge: {
      getSnapshot: jest.fn(async () => current),
      observeSnapshot: jest.fn((listener: (s: Snapshot) => void) => {
        listeners.add(listener);
        listener(current);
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
  await act(async () => openPicker());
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
  await act(async () => openPicker());
  expect(button('Підключити')).toBeEnabled();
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
  openPicker();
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
  openPicker();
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
  openPicker();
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
  expect(screen.getByText('Керування підключено (A3957)')).toBeTruthy();
  expect(screen.getByLabelText('Лівий навушник: ≈60%')).toBeTruthy();
  expect(screen.getByLabelText('Правий навушник: 0%')).toBeTruthy();
  expect(screen.getByLabelText('Футляр: —')).toBeTruthy();
  expect(screen.getByText('Режим звуку: Невідомо')).toBeTruthy();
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
  openPicker();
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
  expect(screen.getByText('Керування підключено (A3957)')).toBeTruthy();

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

test('SDP lookup is explicit and labels cached, observed and unverified evidence separately', async () => {
  const fake = fakePort();
  const response = deferred<Result<SdpEvidence>>();
  const lookupSdpServices = jest.fn((_id: CandidateId) => response.promise);
  const label = 'Перевірити UUID сервісів (SDP)';
  const cached = '0000110b-0000-1000-8000-00805f9b34fb';
  const observed = '0000110e-0000-1000-8000-00805f9b34fb';

  render(<App port={{...fake.port, lookupSdpServices}} />);
  await act(async () => openPicker());
  expect(screen.queryByRole('button', {name: label})).toBeNull();
  await selectCandidate();
  expect(lookupSdpServices).not.toHaveBeenCalled();
  press(label);
  expect(button(label)).toBeDisabled();
  expect(lookupSdpServices).toHaveBeenCalledTimes(1);
  expect(lookupSdpServices).toHaveBeenCalledWith(candidate.id);
  await act(async () =>
    response.resolve({
      ok: true,
      value: {
        cachedUuids: [cached],
        observedUuids: [observed],
        channelMapping: 'unverified',
      },
    }),
  );
  expect(screen.getByText('Кеш Android до запиту')).toBeTruthy();
  expect(screen.getByText(cached)).toBeTruthy();
  expect(
    screen.getByText('UUID від Android після запиту (можуть бути з кешу)'),
  ).toBeTruthy();
  expect(screen.getByText(observed)).toBeTruthy();
  expect(
    screen.getByText('Відповідність UUID каналу RFCOMM не підтверджено.'),
  ).toBeTruthy();
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
  expect(fake.port.bridge.refresh).not.toHaveBeenCalled();
});

test('SDP timeout allows retry; switching devices clears the previous evidence', async () => {
  const fake = fakePort();
  const other = {id: 'opaque-other' as CandidateId, label: 'Інші навушники'};
  fake.setCandidates([candidate, other]);
  const lookupSdpServices = jest.fn(
    async (_id: CandidateId): Promise<Result<SdpEvidence>> => ({
      ok: false,
      error: {code: 'timeout', operation: 'sdp'},
    }),
  );
  const label = 'Перевірити UUID сервісів (SDP)';
  render(<App port={{...fake.port, lookupSdpServices}} />);
  await act(async () => openPicker());
  await selectCandidate();
  await act(async () => press(label));
  const timeout = 'Android не надав список UUID за 15 секунд.';
  expect(screen.getByText(timeout)).toBeTruthy();
  expect(button(label)).toBeEnabled();
  press(other.label);
  expect(screen.queryByText(timeout)).toBeNull();
  expect(lookupSdpServices).toHaveBeenCalledTimes(1);
  await act(async () => press(label));
  expect(lookupSdpServices).toHaveBeenLastCalledWith(other.id);
});

const rfcommLabel = 'Запустити експериментальну перевірку RFCOMM';
const rfcommSuccess =
  'RFCOMM-з’єднання відкрито й закрито. Протокол A3957 не перевірено.';

test('RFCOMM requires explicit user action and reports transport without marking Ready', async () => {
  const fake = fakePort();
  const response = deferred<Result<{outcome: 'connectedAndClosed'}>>();
  const run = jest.fn((_id: CandidateId, _request: string) => response.promise);
  const cancel = jest.fn();
  render(<App port={{...fake.port, rfcommDiagnostic: {run, cancel}}} />);
  await act(async () => openPicker());
  expect(screen.queryByRole('button', {name: rfcommLabel})).toBeNull();
  await selectCandidate();
  expect(run).not.toHaveBeenCalled();
  expect(screen.getByText('0cf12d31-fac3-4553-bd80-d6832e7b3957')).toBeTruthy();
  press(rfcommLabel);
  expect(button(rfcommLabel)).toBeDisabled();
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith(candidate.id, expect.any(String));
  await act(async () =>
    response.resolve({ok: true, value: {outcome: 'connectedAndClosed'}}),
  );
  expect(screen.getByText(rfcommSuccess)).toBeTruthy();
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
  expect(fake.port.bridge.refresh).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
});

test('RFCOMM cancellation is request-scoped and changing the selection clears the result', async () => {
  const fake = fakePort();
  const other = {id: 'opaque-other' as CandidateId, label: 'Інші навушники'};
  fake.setCandidates([candidate, other]);
  const first = deferred<Result<{outcome: 'connectedAndClosed'}>>();
  const second = deferred<Result<{outcome: 'connectedAndClosed'}>>();
  const run = jest
    .fn((_id: CandidateId, _request: string) => first.promise)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  const cancel = jest.fn();
  render(<App port={{...fake.port, rfcommDiagnostic: {run, cancel}}} />);
  await act(async () => openPicker());
  await selectCandidate();
  press(rfcommLabel);
  press('Скасувати перевірку RFCOMM');
  expect(cancel).toHaveBeenCalledWith(run.mock.calls[0][1]);
  await act(async () =>
    first.resolve({
      ok: false,
      error: {code: 'cancelled', operation: 'rfcommProbe'},
    }),
  );
  expect(screen.getByText('Операцію скасовано.')).toBeTruthy();
  press(rfcommLabel);
  press(other.label);
  expect(cancel).toHaveBeenLastCalledWith(run.mock.calls[1][1]);
  expect(run.mock.calls[1][1]).not.toBe(run.mock.calls[0][1]);
  await act(async () =>
    second.resolve({ok: true, value: {outcome: 'connectedAndClosed'}}),
  );
  expect(screen.queryByText(rfcommSuccess)).toBeNull();
});

test('experimental state probe requires an explicit action and does not imply correlation or Ready', async () => {
  const fake = fakePort();
  const response = deferred<Result<{outcome: 'validA3957StateObserved'}>>();
  const run = jest.fn((_id: CandidateId, _request: string) => response.promise);
  const cancel = jest.fn();
  const label = 'Запустити експериментальне читання стану A3957';
  render(<App port={{...fake.port, a3957StateDiagnostic: {run, cancel}}} />);
  await act(async () => openPicker());
  expect(screen.queryByRole('button', {name: label})).toBeNull();
  await selectCandidate();
  expect(run).not.toHaveBeenCalled();
  press(label);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith(candidate.id, expect.any(String));
  expect(button(label)).toBeDisabled();
  await act(async () =>
    response.resolve({ok: true, value: {outcome: 'validA3957StateObserved'}}),
  );
  expect(
    screen.getByText(
      'Отримано коректний стан A3957. Його зв’язок із запитом не підтверджено. З’єднання закрито.',
    ),
  ).toBeTruthy();
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
  expect(fake.port.bridge.refresh).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
});

test('passive A3957 observation is separately opt-in and does not claim that timeout rules out unsolicited state', async () => {
  const fake = fakePort();
  const response = deferred<Result<{outcome: 'validA3957StateObserved'}>>();
  const run = jest.fn((_id: CandidateId, _request: string) => response.promise);
  const request = jest.fn();
  const cancel = jest.fn();
  const label = 'Запустити пасивне спостереження стану A3957';
  render(
    <App
      port={{
        ...fake.port,
        a3957PassiveDiagnostic: {run, cancel},
        a3957StateDiagnostic: {run: request, cancel},
      }}
    />,
  );
  await act(async () => openPicker());
  expect(screen.queryByRole('button', {name: label})).toBeNull();
  await selectCandidate();
  expect(run).not.toHaveBeenCalled();
  press(label);
  expect(run).toHaveBeenCalledWith(candidate.id, expect.any(String));
  expect(request).not.toHaveBeenCalled();
  expect(button(label)).toBeDisabled();
  await act(async () =>
    response.resolve({
      ok: false,
      error: {code: 'timeout', operation: 'a3957PassiveProbe'},
    }),
  );
  expect(
    screen.getByText(/Це не виключає надходження стану без запиту/),
  ).toBeTruthy();
  run.mockResolvedValueOnce({
    ok: true,
    value: {outcome: 'validA3957StateObserved'},
  });
  await act(async () => press(label));
  expect(
    screen.getByText(
      'Отримано коректний стан A3957 без надсилання даних застосунку. З’єднання закрито.',
    ),
  ).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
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
  openPicker();
  await selectCandidate();
  expect(connectReadOnly).not.toHaveBeenCalled();
  await act(async () => press('Підключити (експериментально)'));
  expect(connectReadOnly).toHaveBeenCalledWith(candidate.id);
  expect(fake.port.bridge.connect).not.toHaveBeenCalled();
  expect(screen.getByText('Підключено (експериментально)')).toBeTruthy();
  expect(screen.getByText('≈33%')).toBeTruthy();
  expect(screen.queryByText('Керування підключено (A3957)')).toBeNull();
  expect(screen.queryByRole('button', {name: 'Оновити стан'})).toBeNull();
  await act(async () => press('Відключити'));
  expect(screen.queryByText('≈33%')).toBeNull();
});

test('mode comparison is opt-in and renders the sanitized same-session summary', async () => {
  const live: Snapshot = {
    ...ready,
    profile: null,
    channel: {...ready.channel, phase: 'readOnlyObserved'},
  };
  const fake = fakePort(live);
  const modeDiagnostic = jest.fn(async () => true);
  const port: LibertyControlUiPort = {
    ...fake.port,
    bridge: {...fake.port.bridge, modeDiagnostic},
  };
  render(<App port={port} />);
  const capture = 'Зберегти початковий стан';
  const compare = 'Порівняти з останнім спостереженням';
  await screen.findByRole('button', {name: capture});
  expect(modeDiagnostic).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', {name: compare})).toBeNull();

  await act(async () => press(capture));
  expect(modeDiagnostic).toHaveBeenLastCalledWith(
    'capture',
    live.ownerEpoch,
    live.generation,
  );
  await act(async () =>
    fake.emit({...live, revision: 4, modeDiagnostic: {kind: 'baselineSaved'}}),
  );
  await act(async () => press(compare));
  expect(modeDiagnostic).toHaveBeenLastCalledWith(
    'compare',
    live.ownerEpoch,
    live.generation,
  );
  await act(async () =>
    fake.emit({...live, revision: 5, modeDiagnostic: {kind: 'noNewerFrame'}}),
  );
  expect(screen.getByText('Новішого кадру ще не спостерігали.')).toBeTruthy();

  await act(async () =>
    fake.emit({
      ...live,
      revision: 6,
      modeDiagnostic: {kind: 'inconclusive', reason: 'unsupported_encoding'},
    }),
  );
  expect(screen.getByText(/непідтримуваний формат/)).toBeTruthy();
  await act(async () =>
    fake.emit({
      ...live,
      revision: 7,
      modeDiagnostic: {
        kind: 'compared',
        before: 'anc',
        after: 'normal',
        changedSettings: ['wind_suppression'],
        windDetectionChanged: false,
      },
    }),
  );
  expect(
    screen.getByText(/Шумозаглушення → Звичайний.*приглушення шуму вітру/),
  ).toBeTruthy();
  expect(screen.getByText(/не доказ причини чи збереження/)).toBeTruthy();
  expect(screen.queryByText(/opaque-earbuds|owner-a/)).toBeNull();

  await act(async () => press('Очистити порівняння'));
  expect(modeDiagnostic).toHaveBeenLastCalledWith(
    'clear',
    live.ownerEpoch,
    live.generation,
  );
  await act(async () => fake.emit({...initial, generation: 2, revision: 8}));
  expect(screen.queryByRole('button', {name: compare})).toBeNull();
  expect(screen.queryByText(/Шумозаглушення → Звичайний/)).toBeNull();
  expect(fake.port.bridge.refresh).not.toHaveBeenCalled();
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
  await act(async () => press('Сполучити в налаштуваннях Bluetooth'));
  expect(fake.port.openBluetoothSettings).toHaveBeenCalledTimes(1);
  const last = await screen.findByRole('button', {name: candidate.label});
  expect(connectReadOnly).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(last));
  expect(connectReadOnly).toHaveBeenCalledWith(candidate.id);
  expect(
    await screen.findByRole('header', {name: candidate.label}),
  ).toBeTruthy();
  expect(screen.queryByText('Попередні підключення')).toBeNull();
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

test('cold widget link opens Multipoint and the screen recovers with a fresh session', async () => {
  jest
    .spyOn(Linking, 'getInitialURL')
    .mockResolvedValue('libertycontrol://multipoint');
  const fake = fakePort();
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
  expect(await screen.findByRole('header', {name: 'Multipoint'})).toBeTruthy();
  expect(screen.getByText(/Керування Multipoint недоступне/)).toBeTruthy();
  expect(refreshHosts).not.toHaveBeenCalled();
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
  await act(async () => fake.emit(connected));
  expect(screen.getByText('PC')).toBeTruthy();
  expect(refreshHosts).toHaveBeenCalledWith(initial.ownerEpoch, 1);
  expect(setHostConnection).not.toHaveBeenCalled();
  await act(async () => fake.emit({...initial, revision: 2, generation: 2}));
  expect(screen.getByRole('header', {name: 'Multipoint'})).toBeTruthy();
  expect(screen.queryByText('PC')).toBeNull();
  expect(screen.getByText(/Керування Multipoint недоступне/)).toBeTruthy();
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
  const {unmount} = render(<App port={fakePort().port} />);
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
  expect(
    screen.getByRole('header', {name: 'Навушники не підключено'}),
  ).toBeTruthy();
  unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});
