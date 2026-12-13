# INT-01 · Android integration and hardware acceptance

**Production control is fail-closed. The G1 read-only hardware smoke test passed within the scope below.**
The app lists already-bonded devices; it does not scan, pair, connect audio
or send settings mutations. The production Connect bridge still returns
`profileUnverified` before socket creation. The separate opt-in experiments
use a fixed candidate endpoint with no UUID override, fallback, or test
profile switch. See the [G1 evidence runbook](liberty-control-g1-evidence.md).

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
  bond set. The last positively validated native device key and recent validated
  keys stay in Android preferences; the app receives their matching opaque IDs
  for still-bonded devices. The bonded-list response also includes a valid MAC
  address when Android provides one, for local display only. Commands, intents,
  snapshots, and logs do not use or include this display value. History is not
  connection state and never triggers auto-connect. Profiles, observations and
  active state are not persisted.
- Initial validation and refresh share the existing read-only status reader,
  but both are gated by the same verified profile record. Host information
  remains unknown. See [PROTO-01](liberty-control-protocol.md) for undecided
  evidence and synthetic fixtures.

## Repeatable checks

From the repository root, with JDK 17+ and Kotlin 2.x (no Android or APK):

```sh
src=android/app/src
pkg=java/dev/boonya/libertycontrol
out=$(mktemp -d)
kotlinc "$src/main/$pkg/bluetooth/BondedDevices.kt" \
  "$src/main/$pkg/transport/"*.kt "$src/main/$pkg/protocol/"*.kt \
  "$src/main/$pkg/integration/Wire.kt" "$src/main/$pkg/integration/LibertyControlOwner.kt" \
  "$src/test/$pkg/transport/Bt01Tests.kt" "$src/test/$pkg/protocol/Proto01Tests.kt" \
  "$src/test/$pkg/integration/Int01Tests.kt" -include-runtime -d "$out/checks.jar"
java -cp "$out/checks.jar" dev.boonya.libertycontrol.transport.Bt01Tests
java -cp "$out/checks.jar" dev.boonya.libertycontrol.protocol.Proto01Tests
java -cp "$out/checks.jar" dev.boonya.libertycontrol.integration.Int01Tests
```

Run `npm run lint`, `npm run typecheck` and `npm test -- --runInBand` for the
UI. The JVM suite exercises synthetic validation, but cannot prove Android
bridge delivery, real-device profile acceptance, or protocol correlation.

## Physical path and remaining gates

**Picker smoke test passed (owner-reported):** On Android 17, using [APK run 48546000269](https://github.com/boonya/liberty-control/actions/runs/48546000269) (`dba4075`), the owner granted Bluetooth permission, saw the bonded-device list, selected Liberty 5 (firmware 3.90), and tapped Connect. The app showed «Профіль A3957 не підтверджено», as expected. The subsequent one-shot transport and state probes produced limited hardware evidence; see the [G1 evidence runbook](liberty-control-g1-evidence.md).

The Android picker now exposes an explicit experimental live read-only action.
Its `readOnlyObserved` phase publishes parsed current-session status without
setting the validated profile or opening the production refresh gate. The
app stores only native references to successful connections, not their status;
unbonded devices are omitted from the app’s history. Production Connect remains gated. On Android 17 / firmware 3.90, the
owner confirmed that the experimental view showed status and cleared its
fields on Disconnect. See the [G1 evidence runbook](liberty-control-g1-evidence.md)
for the displayed values and outstanding field cross-checks, later
updates, Bluetooth-off and reconnect checks. This result does not open
the correlated refresh or [mutation](liberty-control-mode01.md) gate.


### App and home-screen widget

Open **Multipoint** from the connected app to mark the active phone and see
the phone first, followed by the other hosts alphabetically. In the app and
widget, choosing a disconnected host when both slots are occupied previews
which secondary will be disconnected. Confirmation authorizes only that
specific change. The native owner requires a newly observed complete list
with the marked phone still active; it sends at most one disconnect for that
secondary, requires another list confirming the vacancy, then sends at most
one connect and checks a final list. It never writes a phone disconnection
or retries a host write. If the second step fails, the old secondary may
remain disconnected. The protocol has no request ID, so this uses fresh
observations of topology, not a correlated hardware acknowledgement.

When offline, the app offers Android Bluetooth settings for pairing and
shows previously successful connections. The widget offers an explicit
reconnect to the last successfully observed, still-bonded device when
Bluetooth is available, otherwise it opens the app. Neither surface
automatically reconnects.

Before shipping, verify these actions on a physical Android launcher and
Liberty 5: mark the actual phone, exercise a successful two-slot swap and an
unavailable target, check the phone remains connected, resize the widget, and
verify the offline fallback with Bluetooth disabled or the device unbonded.
