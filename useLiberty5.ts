import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type {
  BridgeError,
  Candidate,
  CandidateId,
  Liberty5UiPort,
  Result,
  RememberedSelection,
  Snapshot,
} from './liberty5Bridge';

type Command = 'connect' | 'connectReadOnly' | 'disconnect' | 'refresh';
type List =
  | { kind: 'idle' | 'loading' }
  | { kind: 'loaded'; candidates: Candidate[]; preferred: Candidate | null }
  | { kind: 'error'; error: BridgeError };
type State = {
  snapshot: Snapshot | null;
  list: List;
  pending: Command | null;
  commandError: BridgeError | null;
  accessBusy: boolean;
  uiError: 'permission' | 'settings' | 'snapshot' | null;
};

const initialState: State = {
  snapshot: null,
  list: { kind: 'idle' },
  pending: null,
  commandError: null,
  accessBusy: false,
  uiError: null,
};

function available(s: Snapshot | null): s is Snapshot {
  return s?.bluetooth.permission === 'granted' && s.bluetooth.adapter === 'on';
}

export function isReady(s: Snapshot): boolean {
  return (
    available(s) &&
    s.channel.phase === 'ready' &&
    s.channel.candidateId !== null &&
    s.profile?.model === 'A3957' &&
    s.channel.error === null
  );
}

function createConsumer(port: Liberty5UiPort, render: (s: State) => void) {
  const { bridge } = port;
  let state = initialState;
  let disposed = false;
  let pickerOpen = false;
  let listId = 0;
  let readId = 0;
  let commandId = 0;
  let commandCandidate: CandidateId | null = null;
  let commandStart: Snapshot | null = null;
  let rechecking = false;
  let autoAttempted = false;
  let autoPending = false;
  const retired = new Set<string>();

  function update(patch: Partial<State>) {
    state = { ...state, ...patch };
    render(state);
  }

  function accept(next: Snapshot, source: 'event' | 'read' | 'command') {
    const current = state.snapshot;
    if (disposed || retired.has(next.ownerEpoch)) {
      return;
    }
    const ownerChanged = current !== null && current.ownerEpoch !== next.ownerEpoch;
    if (ownerChanged) {
      // Only the observation stream can move an established consumer to a new owner.
      if (source !== 'event') {
        return;
      }
      retired.add(current.ownerEpoch);
    } else if (
      current &&
      (next.revision <= current.revision || next.generation < current.generation)
    ) {
      return;
    }

    const accessChanged =
      ownerChanged ||
      current?.bluetooth.permission !== next.bluetooth.permission ||
      current?.bluetooth.adapter !== next.bluetooth.adapter;
    const contextChanged = accessChanged || current?.generation !== next.generation;
    const commandSuperseded =
      commandStart !== null &&
      (accessChanged ||
        next.generation > commandStart.generation + 1 ||
        ((state.pending === 'connect' || state.pending === 'connectReadOnly') &&
          next.channel.candidateId !== null &&
          next.channel.candidateId !== commandCandidate));
    if (commandSuperseded) {
      commandId++;
      commandStart = null;
    }
    update({
      snapshot: next,
      commandError: null,
      ...(commandSuperseded ? { pending: null } : {}),
    });
    if (!rechecking) maybeAutoConnect();
    // System bond changes can publish a revision without changing the generation.
    if (contextChanged || (source === 'event' && next.channel.phase !== 'readOnlyObserved' && current?.channel.phase === next.channel.phase)) {
      loadList();
    }
  }

  async function maybeAutoConnect() {
    const start = state.snapshot;
    if (disposed || autoAttempted || autoPending || rechecking || pickerOpen || !bridge.connectReadOnly ||
        !port.getRememberedSelection || !available(start) ||
        start.channel.phase !== 'idle' || start.channel.error || state.pending) return;
    autoPending = true;
    try {
      const preferred = await port.getRememberedSelection();
      if (disposed || pickerOpen || rechecking || state.pending || !available(state.snapshot) ||
          state.snapshot.channel.phase !== 'idle' ||
          state.snapshot.ownerEpoch !== start.ownerEpoch || state.snapshot.generation !== start.generation ||
          preferred.ownerEpoch !== start.ownerEpoch || preferred.generation !== start.generation) return;
      autoAttempted = true;
      if (!preferred.candidateId) return;
      await command('connectReadOnly', preferred.candidateId);
    } catch {
      autoAttempted = true;
      // The manual picker remains available when the remembered target cannot be read.
    } finally {
      autoPending = false;
    }
  }

  async function loadList() {
    const id = ++listId;
    const context = state.snapshot;
    if (!pickerOpen || rechecking || !available(context)) {
      update({ list: { kind: 'idle' } });
      return;
    }
    update({ list: { kind: 'loading' } });

    let result: Awaited<ReturnType<typeof bridge.listBondedCandidates>>;
    let remembered: RememberedSelection | undefined;
    try {
      result = await bridge.listBondedCandidates();
      if (result.ok) {
        remembered = await port.getRememberedSelection?.().catch(() => undefined);
      }
    } catch {
      result = { ok: false, error: { code: 'internal', operation: 'list' } };
    }
    const current = state.snapshot;
    if (
      disposed ||
      id !== listId ||
      !available(current) ||
      current.ownerEpoch !== context.ownerEpoch ||
      current.generation !== context.generation
    ) {
      return;
    }
    if (!result.ok) {
      update({ list: { kind: 'error', error: result.error } });
    } else if (
      result.value.ownerEpoch === context.ownerEpoch &&
      result.value.generation === context.generation
    ) {
      const { candidates } = result.value;
      const preferred =
        remembered?.ownerEpoch === context.ownerEpoch &&
        remembered.generation === context.generation
          ? candidates.find(item => item.id === remembered.candidateId) ?? null
          : null;
      update({ list: { kind: 'loaded', candidates, preferred } });
    } else {
      update({
        list: { kind: 'error', error: { code: 'cancelled', operation: 'list' } },
      });
    }
  }

  async function reconcile() {
    const id = ++readId;
    rechecking = true;
    ++listId;
    update({ list: { kind: 'idle' }, uiError: null });
    let checked = false;
    try {
      const next = await bridge.getSnapshot();
      if (!disposed && id === readId) {
        accept(next, 'read');
        checked = true;
      }
    } catch {
      if (!disposed && id === readId) {
        update({ uiError: 'snapshot' });
      }
    } finally {
      if (!disposed && id === readId) {
        rechecking = false;
        if (checked) {
          maybeAutoConnect();
          loadList();
        }
      }
    }
  }

  async function command(operation: Command, candidateId: CandidateId | null) {
    const start = state.snapshot;
    if (!available(start) || rechecking) {
      return;
    }
    if (operation === 'connectReadOnly' && !bridge.connectReadOnly) {
      return;
    }
    const connecting = operation === 'connect' || operation === 'connectReadOnly';
    if (operation === 'disconnect') {
      if (
        state.pending === 'disconnect' ||
        start.channel.phase === 'disconnecting' ||
        (start.channel.phase === 'idle' && state.pending !== 'connect' && state.pending !== 'connectReadOnly')
      ) {
        return;
      }
    } else if (state.pending !== null) {
      return;
    }
    if (
      connecting &&
      (!candidateId ||
        state.list.kind !== 'loaded' ||
        !state.list.candidates.some(item => item.id === candidateId) ||
        (start.channel.phase !== 'idle' && (operation === 'connectReadOnly' || !isReady(start))))
    ) {
      return;
    }
    if (operation === 'refresh' && !isReady(start)) {
      return;
    }

    const id = ++commandId;
    commandStart = start;
    commandCandidate = candidateId;
    update({ pending: operation, commandError: null });
    let result: Result<Snapshot>;
    try {
      if (operation === 'connect' && candidateId !== null) {
        result = await bridge.connect(candidateId);
      } else if (operation === 'connectReadOnly' && candidateId !== null && bridge.connectReadOnly) {
        result = await bridge.connectReadOnly(candidateId);
      } else if (operation === 'refresh') {
        result = await bridge.refresh();
      } else if (operation === 'disconnect') {
        result = await bridge.disconnectControl();
      } else {
        return;
      }
    } catch {
      result = { ok: false, error: { code: 'internal', operation } };
    }

    const current = state.snapshot;
    if (disposed || id !== commandId || current?.ownerEpoch !== start.ownerEpoch) {
      return;
    }
    commandStart = null;
    update({ pending: null });
    if (result.ok) {
      const next = result.value;
      const maxGeneration = start.generation + (operation === 'refresh' ? 0 : 1);
      if (
        next.ownerEpoch === start.ownerEpoch &&
        next.generation >= start.generation &&
        next.generation <= maxGeneration &&
        (!connecting || next.channel.candidateId === candidateId)
      ) {
        accept(next, 'command');
      }
    } else if (current.revision === start.revision) {
      // Without a newer owner snapshot, show the typed command rejection.
      // Published errors and channel phases always come from snapshots.
      update({ commandError: result.error });
    }
  }

  async function access(action: 'permission' | 'settings' | 'bluetooth') {
    if (state.accessBusy) {
      return;
    }
    update({ accessBusy: true, uiError: null });
    try {
      if (action === 'permission') {
        await port.requestBluetoothPermission();
        if (!disposed) {
          await reconcile();
        }
      } else if (action === 'settings') {
        await port.openAppSettings();
      } else {
        await port.openBluetoothSettings();
      }
    } catch {
      if (!disposed) {
        update({ uiError: action === 'permission' ? 'permission' : 'settings' });
      }
    } finally {
      if (!disposed) {
        update({ accessBusy: false });
      }
    }
  }

  // Subscribe first; the initial read must not overwrite a newer event.
  const unsubscribe = bridge.observeSnapshot(s => accept(s, 'event'));
  reconcile();
  let lastAppState = AppState.currentState;
  const appState = AppState.addEventListener('change', next => {
    const returning = next === 'active' && lastAppState !== 'active';
    lastAppState = next;
    if (returning) {
      reconcile();
    }
  });

  return {
    setPickerOpen(open: boolean) {
      if (open !== pickerOpen) {
        pickerOpen = open;
        loadList();
      }
    },
    reload: reconcile,
    command,
    access,
    dispose() {
      disposed = true;
      unsubscribe();
      appState.remove();
    },
  };
}

export function useLiberty5(port: Liberty5UiPort | undefined, pickerOpen: boolean) {
  const [state, setState] = useState(initialState);
  const ref = useRef<ReturnType<typeof createConsumer> | null>(null);
  useEffect(() => {
    setState(initialState);
    if (!port) {
      return;
    }
    const consumer = createConsumer(port, setState);
    ref.current = consumer;
    return () => {
      ref.current = null;
      consumer.dispose();
    };
  }, [port]);
  useEffect(() => {
    ref.current?.setPickerOpen(pickerOpen);
  }, [pickerOpen, port]);

  return {
    state,
    reload: () => ref.current?.reload(),
    access: (action: Parameters<ReturnType<typeof createConsumer>['access']>[0]) =>
      ref.current?.access(action),
    connect: (id: CandidateId) => ref.current?.command('connect', id),
    connectReadOnly: (id: CandidateId) => ref.current?.command('connectReadOnly', id),
    disconnect: () => ref.current?.command('disconnect', null),
    refresh: () => ref.current?.command('refresh', null),
  };
}
