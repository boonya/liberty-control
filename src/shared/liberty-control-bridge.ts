// Wire DTOs shared with INT-01. IDs are opaque and scoped to an owner epoch.
export type CandidateId = string & {readonly __candidateId: unique symbol};
export type HostId = string & {readonly __hostId: unique symbol};
export type Candidate = {
  id: CandidateId;
  label: string;
  displayAddress?: string;
};
export type Permission = 'unknown' | 'granted' | 'denied' | 'blocked';
export type Adapter = 'unknown' | 'unavailable' | 'off' | 'on';
export type Phase =
  | 'idle'
  | 'connecting'
  | 'validating'
  | 'ready'
  | 'readOnlyObserved'
  | 'disconnecting';
export type ErrorCode =
  | 'permissionDenied'
  | 'permissionBlocked'
  | 'adapterUnavailable'
  | 'adapterOff'
  | 'candidateNotFound'
  | 'busy'
  | 'notReady'
  | 'timeout'
  | 'cancelled'
  | 'transportLost'
  | 'transportFailure'
  | 'profileUnverified'
  | 'incompatibleProfile'
  | 'invalidResponse'
  | 'internal';
export type BridgeError = {
  code: ErrorCode;
  operation:
    | 'list'
    | 'connect'
    | 'connectReadOnly'
    | 'disconnect'
    | 'refresh'
    | 'monitor'
    | 'sdp'
    | 'rfcommProbe'
    | 'a3957StateProbe'
    | 'a3957PassiveProbe';
};
export type Observed<T> = {value: T; observedAtMs: number};
export type BatteryReading =
  | {scale: 'percent'; value: number}
  | {scale: 'steps'; value: number; max: number};
export type Battery = {
  left: BatteryReading | null;
  right: BatteryReading | null;
  case: BatteryReading | null;
};
export type AmbientMode = 'normal' | 'anc' | 'transparency';
export type Capability = 'unknown' | 'supported' | 'unsupported';
export type Host = {
  id: HostId;
  label: string | null;
  connected?: boolean;
  thisPhone?: boolean;
};
export type Multipoint = {
  capability: Capability;
  enabled: Observed<boolean> | null;
  hostsCapability: Capability;
  hosts: Observed<Host[]> | null;
};
export type ModeSetting =
  | 'manual_strength'
  | 'adaptive_strength'
  | 'transparency_profile'
  | 'anc_profile'
  | 'wind_suppression'
  | 'transportation_profile';
export type ModeDiagnostic =
  | {kind: 'baselineSaved'}
  | {kind: 'noNewerFrame'}
  | {
      kind: 'inconclusive';
      reason:
        | 'wrong_length'
        | 'unsupported_encoding'
        | 'opaque_sensitivity_changed';
    }
  | {
      kind: 'compared';
      before: AmbientMode;
      after: AmbientMode;
      changedSettings: ModeSetting[];
      windDetectionChanged: boolean;
    };
export type ModeAction = 'capture' | 'compare' | 'clear';
export type Snapshot = {
  ownerEpoch: string;
  generation: number;
  revision: number;
  bluetooth: {permission: Permission; adapter: Adapter};
  channel: {
    phase: Phase;
    candidateId: CandidateId | null;
    deviceName?: string | null;
    error: BridgeError | null;
  };
  profile: {model: 'A3957'; validatedAtMs: number} | null;
  battery: Observed<Battery> | null;
  ambient: Observed<AmbientMode> | null;
  modeIoBusy?: boolean;
  awaitingMode?: AmbientMode | null;
  multipoint: Multipoint;
  modeDiagnostic?: ModeDiagnostic | null;
};
export type Result<T> = {ok: true; value: T} | {ok: false; error: BridgeError};
export type BondedCandidates = {
  ownerEpoch: string;
  generation: number;
  candidates: Candidate[];
  history?: CandidateId[];
};
export type LibertyControlBridge = {
  listBondedCandidates(): Promise<Result<BondedCandidates>>;
  getSnapshot(): Promise<Snapshot>;
  observeSnapshot(listener: (s: Snapshot) => void): () => void;
  connect(id: CandidateId): Promise<Result<Snapshot>>;
  connectReadOnly?(id: CandidateId): Promise<Result<Snapshot>>;
  disconnectControl(): Promise<Result<Snapshot>>;
  refresh(): Promise<Result<Snapshot>>;
  tryAmbient?(
    target: AmbientMode,
    epoch: string,
    generation: number,
  ): Promise<
    | 'blocked'
    | 'stale'
    | 'used'
    | 'unchanged'
    | 'unsupported'
    | 'sent'
    | 'unknown'
  >;
  markThisPhone?(
    epoch: string,
    generation: number,
    id: HostId,
  ): Promise<boolean>;
  setHostConnection?(
    epoch: string,
    generation: number,
    id: HostId,
    connect: boolean,
    expectedSecondary: HostId | null,
  ): Promise<boolean>;
  refreshHosts?(epoch: string, generation: number): Promise<boolean>;
  refreshAmbient?(epoch: string, generation: number): Promise<boolean>;
  modeDiagnostic?(
    action: ModeAction,
    epoch: string,
    generation: number,
  ): Promise<boolean>;
};

export type SdpEvidence = {
  cachedUuids: string[] | null;
  observedUuids: string[] | null;
  channelMapping: 'unverified';
};

export type RfcommEvidence = {outcome: 'connectedAndClosed'};
export type A3957StateEvidence = {outcome: 'validA3957StateObserved'};

// UI-only companion to the bridge contract, scoped to the current bonded list.
export type RememberedSelection = {
  ownerEpoch: string;
  generation: number;
  candidateId: CandidateId | null;
};

// Permission requests are explicit user actions;
// after request completion, the bridge must expose the updated access state.
export type LibertyControlUiPort = {
  bridge: LibertyControlBridge;
  lookupSdpServices?(id: CandidateId): Promise<Result<SdpEvidence>>;
  rfcommDiagnostic?: {
    run(id: CandidateId, requestId: string): Promise<Result<RfcommEvidence>>;
    cancel(requestId: string): void;
  };
  a3957StateDiagnostic?: {
    run(
      id: CandidateId,
      requestId: string,
    ): Promise<Result<A3957StateEvidence>>;
    cancel(requestId: string): void;
  };
  a3957PassiveDiagnostic?: LibertyControlUiPort['a3957StateDiagnostic'];
  getRememberedSelection?(): Promise<RememberedSelection>;
  requestBluetoothPermission(): Promise<void>;
  openAppSettings(): Promise<void>;
  openBluetoothSettings(): Promise<void>;
};
