# INT-01 · Android integration and hardware acceptance

**Production is fail-closed. G1 is open.** The app can check Bluetooth access
and list already-bonded devices. It does not scan, pair, connect audio or send
a read or mutation to an unverified endpoint. Explicit Connect on a current
bonded device returns `profileUnverified` before socket creation. This is the
safe diagnostic path for the APK; there is deliberately no UUID override,
connection probe, or test profile switch in the production module.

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
  observations and retire the channel. Between exchanges there is no passive
  RFCOMM reader or polling: ACL loss is handled when reported, while a
  socket-only failure with no system event is detected by the next exchange.
  This limitation needs hardware review before enabling live readiness.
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

**Picker smoke test passed (owner-reported):** On Android 17, using [APK run 48546000269](https://github.com/boonya/liberty5-control/actions/runs/48546000269) (`dba4075`), the owner granted Bluetooth permission, saw the bonded-device list, selected Liberty 5 (firmware 3.90), and tapped Connect. The app showed «Профіль A3957 не підтверджено», as expected. Live RFCOMM and status reads were not verified; G1 remains open.

1. Install the signed GitHub Actions APK on the Android 17 test phone. Record
   the run URL, commit, OS build and earbud firmware if known. Open the picker,
   deny Nearby devices, then retry and grant; if Android blocks a subsequent
   request, use the offered app Settings action, grant and return. Verify
   access updates, only already-bonded candidates are listed, and no connect
   starts on grant, resume or restart.
2. With the A3957 already bonded, select it and explicitly press Connect.
   Expect the profile-unverified error and no ready view, status or change
   to audio/bonding. Turn Bluetooth off and on and unbond/rebond through
   Settings; verify the picker invalidates and reloads. These checks prove
   the gate and platform plumbing, not the live protocol.
3. Separately obtain and review physical evidence for the **exact secure
   Classic RFCOMM service endpoint**, accepted framing/model discriminator,
   and request/reply discrimination for both initial validation and repeated
   refresh. Test with user-driven status changes and unsolicited/late
   same-command state updates. A guessed/fallback UUID, first valid-looking
   frame, quiet period, or drain-and-retry does not establish correlation.
   Follow the [G1 evidence runbook](liberty5-g1-evidence.md) to collect and
   review the evidence locally before writing any diagnostic transport code.
   If a read cannot be discriminated, keep production gated and find a
   separately substantiated read exchange. Do not retain or publish raw
   frames, addresses, serials or host IDs in the evidence report.
4. Only after independent review of that evidence, enable the exact profile
   in a new change and use its Actions APK to repeat connect, refresh,
   cancellation, adapter/bond loss and reconnect. Verify a battery slot and
   scale against device evidence; leave any unsubstantiated optional field
   unknown. Confirm control disconnect leaves bonding and OS audio alone.
   Record the signed APK commit/run and sanitized measured outcomes before
   closing G1.
