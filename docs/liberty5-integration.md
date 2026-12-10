# INT-01 · Android integration and hardware acceptance

**Production control is fail-closed. The G1 read-only hardware smoke test passed within the scope below.**
The app lists already-bonded devices; it does not scan, pair, connect audio
or send settings mutations. The production Connect bridge still returns
`profileUnverified` before socket creation. The separate opt-in experiments
use a fixed candidate endpoint with no UUID override, fallback, or test
profile switch. See the [G1 evidence runbook](liberty5-g1-evidence.md).

## Implementation

- `MainApplication` owns one coordinator; the RN module only marshals the
  contract and events. Foreground return and adapter, bond and ACL broadcasts
  reconcile Bluetooth state. Android 12+ asks only for `BLUETOOTH_CONNECT`
  and only via the picker action. A platform request result distinguishes
  Retry from Settings; the initial permission check does not imply blocked.
- The owner serializes state and stamps pending commands. Bond/access queries,
  RFCOMM work, and socket cleanup run off the UI and state threads. A different
  candidate cannot open before the old close, and socket-open alone is never
  ready. Read failure, access loss, bond loss, disconnect and timeout clear
  observations and retire the channel. In the gated production flow there is no passive
  RFCOMM reader or polling: ACL loss is handled when reported, while a
  socket-only failure with no system event is detected by the next exchange.
  In the experimental read-only flow a single reader remains active after the
  first frame; EOF or read failure retires the session. A quiet connection
  does not imply fresh data.
- Candidate IDs are random, process-epoch scoped, and remapped from the live
  bond set. The one private preference is the last positively validated native
  device key; the picker gets only a scoped opaque hint for a still-bonded
  device. The hint is not connection state and never triggers auto-connect.
  No profile, observations or active state are persisted. Production has no
  verified profile, so it cannot write a new preference today.
- Initial validation and refresh share the existing read-only status reader,
  but both are gated by the same verified profile record. Host information
  remains unknown. See [PROTO-01](liberty5-protocol.md) for undecided
  evidence and synthetic fixtures.

## Repeatable checks

From the repository root, with JDK 17+ and Kotlin 2.x (no Android or APK):

```sh
src=android/app/src
pkg=java/com/liberty5control
out=$(mktemp -d)
kotlinc "$src/main/$pkg/bluetooth/BondedDevices.kt" \
  "$src/main/$pkg/transport/"*.kt "$src/main/$pkg/protocol/"*.kt \
  "$src/main/$pkg/integration/Wire.kt" "$src/main/$pkg/integration/Liberty5Owner.kt" \
  "$src/test/$pkg/transport/Bt01Tests.kt" "$src/test/$pkg/protocol/Proto01Tests.kt" \
  "$src/test/$pkg/integration/Int01Tests.kt" -include-runtime -d "$out/checks.jar"
java -cp "$out/checks.jar" com.liberty5control.transport.Bt01Tests
java -cp "$out/checks.jar" com.liberty5control.protocol.Proto01Tests
java -cp "$out/checks.jar" com.liberty5control.integration.Int01Tests
```

Run `npm run lint`, `npm run typecheck` and `npm test -- --runInBand` for the
UI. The JVM suite exercises synthetic validation, but cannot prove Android
bridge delivery, real-device profile acceptance, or protocol correlation.

## Physical path and remaining gates

**Picker smoke test passed (owner-reported):** On Android 17, using [APK run 48546000269](https://github.com/boonya/liberty5-control/actions/runs/48546000269) (`dba4075`), the owner granted Bluetooth permission, saw the bonded-device list, selected Liberty 5 (firmware 3.90), and tapped Connect. The app showed «Профіль A3957 не підтверджено», as expected. The subsequent one-shot transport and state probes produced limited hardware evidence; see the [G1 evidence runbook](liberty5-g1-evidence.md).

The Android picker now exposes an explicit experimental live read-only action.
Its `readOnlyObserved` phase publishes parsed current-session status without
setting the validated profile, persisting selection or state, or opening the
refresh gate. Production Connect remains gated. On Android 17 / firmware 3.90, the
owner confirmed that the experimental view showed status and cleared its
fields on Disconnect. See the [G1 evidence runbook](liberty5-g1-evidence.md)
for the displayed values and outstanding field cross-checks, later
updates, Bluetooth-off and reconnect checks. This result does not open
the correlated refresh or [mutation](liberty5-mode01.md) gate.
