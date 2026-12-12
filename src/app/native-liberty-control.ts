import {
  Linking,
  NativeEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
} from 'react-native';
import type {
  LibertyControlBridge,
  LibertyControlUiPort,
  CandidateId,
  Result,
  SdpEvidence,
  RfcommEvidence,
  A3957StateEvidence,
  RememberedSelection,
  Snapshot,
} from '@/shared/liberty-control-bridge';

type NativeLibertyControl = Omit<LibertyControlBridge, 'observeSnapshot'> & {
  lookupSdpServices(id: CandidateId): Promise<Result<SdpEvidence>>;
  probeRfcomm?(
    id: CandidateId,
    requestId: string,
  ): Promise<Result<RfcommEvidence>>;
  probeA3957State?(
    id: CandidateId,
    requestId: string,
  ): Promise<Result<A3957StateEvidence>>;
  probeA3957Passive?(
    id: CandidateId,
    requestId: string,
  ): Promise<Result<A3957StateEvidence>>;
  cancelRfcommProbe?(requestId: string): void;
  addListener(name: string): void;
  removeListeners(count: number): void;
  getRememberedSelection(): Promise<RememberedSelection>;
  permissionRequestCompleted(result: string): Promise<void>;
  openBluetoothSettings(): Promise<void>;
};

function createPort(native: NativeLibertyControl): LibertyControlUiPort {
  const events = new NativeEventEmitter(native);
  return {
    bridge: {
      getSnapshot: () => native.getSnapshot(),
      listBondedCandidates: () => native.listBondedCandidates(),
      connect: (id) => native.connect(id),
      connectReadOnly: native.connectReadOnly
        ? (id) => native.connectReadOnly!(id)
        : undefined,
      disconnectControl: () => native.disconnectControl(),
      refresh: () => native.refresh(),
      tryAmbient: native.tryAmbient
        ? (target, epoch, generation) =>
            native.tryAmbient!(target, epoch, generation)
        : undefined,
      markThisPhone: native.markThisPhone
        ? (epoch, generation, id) =>
            native.markThisPhone!(epoch, generation, id)
        : undefined,
      setHostConnection: native.setHostConnection
        ? (epoch, generation, id, connect, secondary) =>
            native.setHostConnection!(epoch, generation, id, connect, secondary)
        : undefined,
      refreshHosts: native.refreshHosts
        ? (epoch, generation) => native.refreshHosts!(epoch, generation)
        : undefined,
      refreshAmbient: native.refreshAmbient
        ? (epoch, generation) => native.refreshAmbient!(epoch, generation)
        : undefined,
      modeDiagnostic: native.modeDiagnostic
        ? (action, epoch, generation) =>
            native.modeDiagnostic!(action, epoch, generation)
        : undefined,
      observeSnapshot(listener) {
        let active = true;
        let latest: Snapshot | undefined;
        const retired = new Set<string>();
        const accept = (snapshot: Snapshot, event: boolean) => {
          if (!active || retired.has(snapshot.ownerEpoch)) {
            return;
          }
          if (latest?.ownerEpoch === snapshot.ownerEpoch) {
            if (snapshot.revision <= latest.revision) {
              return;
            }
          } else if (latest) {
            if (!event) {
              return;
            }
            retired.add(latest.ownerEpoch);
          }
          latest = snapshot;
          listener(snapshot);
        };
        const subscription = events.addListener(
          'libertyControlSnapshot',
          (snapshot: Snapshot) => accept(snapshot, true),
        );
        // Subscribe first so a racing event always wins over a stale initial read.
        native.getSnapshot().then(
          (snapshot) => accept(snapshot, false),
          () => {},
        );
        return () => {
          if (active) {
            active = false;
            subscription.remove();
          }
        };
      },
    },
    lookupSdpServices: (id) => native.lookupSdpServices(id),
    rfcommDiagnostic:
      native.probeRfcomm && native.cancelRfcommProbe
        ? {
            run: (id, requestId) => native.probeRfcomm!(id, requestId),
            cancel: (requestId) => native.cancelRfcommProbe!(requestId),
          }
        : undefined,
    a3957StateDiagnostic:
      native.probeA3957State && native.cancelRfcommProbe
        ? {
            run: (id, requestId) => native.probeA3957State!(id, requestId),
            cancel: (requestId) => native.cancelRfcommProbe!(requestId),
          }
        : undefined,
    a3957PassiveDiagnostic:
      native.probeA3957Passive && native.cancelRfcommProbe
        ? {
            run: (id, requestId) => native.probeA3957Passive!(id, requestId),
            cancel: (requestId) => native.cancelRfcommProbe!(requestId),
          }
        : undefined,
    getRememberedSelection: () => native.getRememberedSelection(),
    async requestBluetoothPermission() {
      if (Number(Platform.Version) < 31) {
        return;
      }
      const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      );
      await native.permissionRequestCompleted(result);
    },
    openAppSettings: () => Linking.openSettings(),
    openBluetoothSettings: () => native.openBluetoothSettings(),
  };
}

const native: NativeLibertyControl | undefined = NativeModules.LibertyControl;
export const nativeLibertyControlPort =
  Platform.OS === 'android' && native ? createPort(native) : undefined;
