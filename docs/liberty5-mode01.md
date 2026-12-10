# MODE-01 · Read-only ambient-mode comparison and offline planning

**Decision: opt-in hardware trial only.** The pinned reference describes the
A3957 mode-change packet, but preservation on firmware 3.90 is unverified.
Normal Connect and Refresh are unchanged. The experimental session can send
one explicitly confirmed command from a recent validated sample. A socket
write is not treated as an acknowledgment.

## What the pin establishes

References are relative to [OpenSCQ30 at the PROTO-01 pin][pin].

- `a3957.rs` selects the A3957 sound-mode module.
  `a3957/modules/sound_modes/setting_handler.rs` changes only the
  ambient selector in the typed target; `a3957/modules/sound_modes.rs`
  registers the v2 migration path. The ambient selector has no parent
  requirement; with only that selector changed, the migration planner
  can reach the target in one step. Neither the planner nor this model
  proves that firmware retains the other settings during that step.
- `a3957/packets/inbound/state_update.rs` reads seven sound-mode bytes
  at body offsets 119–125. `a3957/structures/sound_modes.rs` serializes
  a seven-byte body in the same field order: ambient selector, packed
  manual/adaptive strengths, transparency profile, ANC profile, wind
  flags, adaptive sensitivity, transportation profile. The v2
  `migration_state_modifier.rs` sends the full body with command
  `06 81`. The legacy four-byte `SetSoundModes` with that command
  is not the path for A3957. The v2 `packet_handler.rs` separately
  handles inbound mode updates on `06 01`.
- Parse/serialize is not generally lossless: `common/macros.rs`
  defaults unknown mode enum values; the shared strength parser clamps
  the manual nibble to 1–5 and defaults an unrecognized adaptive nibble
  to Weak. The wind parser retains only bits 0–1 (suppression enabled
  and detected) and the serializer clears upper bits. Detection is
  read-only in the setting handler, but is serialized into the outbound
  body. A raw six-byte carry-forward avoids host-side normalization,
  but cannot establish that replaying inbound-only, reserved or
  mode-dependent values is valid, or that firmware preserves dormant
  settings when changing the selector. Rejecting noncanonical input
  alone does not solve those gaps.
- The migration modifier waits for the generic controller's
  command-matched response and updates its local state to the sent
  step. It does not interpret a success/error payload or independently
  read back that step. The controller may retry on timeout. This is
  not evidence of apply, safe retry, or unambiguous correlation.
  The read-only diagnostic compares validated observations; it cannot
  establish a fresh full settings baseline for a write.

## Offline comparison

`compareA3957Modes` accepts exactly two seven-byte blocks. The offline
caller must first establish that both come from validated A3957 observations;
the comparator does not validate any enclosing frame or read from a socket.
It uses these zero-based block offsets:

| Offset | Interpretation in the pin | Comparison |
| --- | --- | --- |
| 0 | ANC 0, transparency 1, normal 2 | Report before/after selectors (identical for a selector no-op). |
| 1 | Upper nibble manual strength 1–5, lower nibble adaptive strength 0–2 | Compare nibbles separately, without clamping or defaulting. |
| 2 | Transparency profile 0 or 1 | Compare even outside transparency mode. |
| 3 | ANC profile: manual 0, adaptive 1, transportation 2 | Compare even outside ANC mode. |
| 4 | Bit 0 suppression enabled; bit 1 detected; upper bits unmodeled | Compare suppression as a setting and detection separately. Reject any unmodeled bits, even when unchanged. |
| 5 | Adaptive sensitivity, parsed as an unrestricted byte | Compare as opaque: equality is bytewise only; a change is inconclusive, not presumed transient or a known setting change. |
| 6 | Transportation profile: plane 0, car 3 | Compare even when transportation is inactive. |

Wrong lengths and unsupported encodings in either block are inconclusive,
including when the same unsupported value appears twice. A comparable
result with an empty settings diff means the modeled settings matched
in these two observations and the opaque byte was equal. It does not show
that a write was accepted, that a refresh caused either observation, that
dormant settings persist after returning to a mode, or that anything
outside this block was preserved. No raw bytes are exposed via G1 or the
UI. Synthetic fixtures run with the [PROTO-01 standalone JVM checks](liberty5-protocol.md#synthetic-checks-standalone-jvm-no-android-sdk-or-apk).

## Experimental offline transition planner

`planOfflineA3957ModeTransition` takes a seven-byte observation and an explicit
ANC, Transparency or Normal target. The caller must establish the observation's
provenance; the planner does not validate device identity, session or freshness.
It uses the same canonical field checks as the comparator and additionally rejects
active wind detection (an inbound transient bit) and nonzero opaque sensitivity.
Zero sensitivity is an offline fixture constraint, **not** a documented device
default or a value established safe to replay. It is never substituted for a
different observed value. All checks precede no-op detection.

An accepted same-selector request returns no data. Otherwise the planner copies the
block and changes byte 0 only, leaving bytes 1–6 exactly as observed, including
settings for inactive modes. The result is labeled `OfflineCandidate`. It is not
a command or a device-safe payload and says nothing about firmware persistence.
There are no live callers. The standalone JVM suite exercises synthetic fixtures
for all six directions, same-selector requests, byte preservation with varied
settings, and rejection of malformed, reserved, transient and opaque values.
No repeat physical switching test is needed for this offline work.

The offline encoder wraps only an accepted `OfflineCandidate` in the
Soundcore host frame with command `06 81`, a total length of 17 bytes,
and the existing additive checksum. This is an independent Kotlin
implementation of the documented wire layout, not a port of the
OpenSCQ30 serializer or migration controller. A fixed synthetic vector
checks framing and checksum; no frame is sent to hardware.

## In-app diagnostic: manual use

1. In Liberty 5 Control, select bonded Liberty 5 earbuds and start the **experimental
   read-only** connection. Wait for observed status. The comparison is not available in
   the device picker before connection, the one-shot probes, or production Connect.
2. Tap **Зберегти початковий стан** (save baseline). This opts in and uses the latest
   validated A3957 mode block already received on that connection, from a full state
   frame or a subsequent mode update.
3. Switch ambient mode using an earbud control. Alternatively, use the official
   Soundcore app **only if both apps can coexist without interrupting the experimental
   connection**. If Soundcore takes over the connection, start a new baseline after
   reconnecting and use the earbud controls instead. Do not compare across connections.
4. Tap **Порівняти з останнім спостереженням** (compare with latest observation).
   If there is no newer validated mode observation, the app says so; wait and try again. There is
   no polling, new request or automatic retry. The stream retains its existing single
   RequestState at connection time; the diagnostic buttons send nothing to the earbuds.
5. The summary shows observed selectors, names of differing modeled settings,
   and whether wind detection differed, or why comparison was inconclusive. The newer
   sample becomes the next baseline after each comparison with a newer frame (including
   an inconclusive one). The comparison uses the latest frame, not necessarily every
   intermediate frame. A later reception may contain identical or repeated state;
   receipt order is not proof of freshness, cause, or an app write. An empty diff
   does not establish preservation.
6. Tap **Очистити порівняння** to forget the baseline and summary, or disconnect.
   They are held in memory only, and cleared on session retirement (including loss
   of access or malformed stream data) or native module invalidation. The diagnostic
   exposes no bytes, device identifiers, or setting values other than the two mode
   labels. Report only the sanitized summary.

## Mode-only stream observations

The pinned `a3957/modules/sound_modes.rs` registers the v2 handler with
A3957's `SoundModes` type. The handler in
`common/modules/sound_modes_v2/packet_handler.rs` passes inbound `06 01`
bodies directly to that type's parser, which reads the same seven fields
listed above starting at body offset zero (no identity or status fields).
The generic upstream adapter ignores trailing bytes; this reader supports
only the exact seven-byte body and does not infer a layout for variants.

The experimental live stream accepts these observations only after a
checksum-, shape- and identity-validated full A3957 frame on that socket.
Before identity, mode updates do not contribute observations. After identity,
a wrong body length retires the stream like a malformed full state frame;
the existing framing and checksum checks still apply throughout. A valid
mode-only frame updates ambient and becomes the latest comparison sample.
Battery and multipoint keep their previous values and observation timestamps.
Unknown mode encodings are not defaulted: an unknown selector gives no
ambient value and unsupported mode bytes remain inconclusive for comparison.
One-shot probes and production status handling are unchanged. No extra
request, notification acknowledgment or mode-setting command is sent.

## Hardware trial: one command, no Bluetooth capture

1. In Soundcore, note the active mode and current ANC, transparency and
   wind-suppression settings. Close Soundcore. Use your bonded Liberty 5.
2. Install the signed Actions APK and start the experimental read-only
   connection. Wait for state, then choose one inactive target within 30 seconds:
   ANC, Transparency, or Normal. Review the warning and confirm once.
3. Record the status and observed mode. If sent or unknown, do not retry.
   Disconnect and reopen Soundcore to independently check actual mode and
   settings, including dormant settings when returning to their modes.
4. Report the starting/target/observed modes, status, and whether any settings
   changed. No raw Bluetooth data is needed.

An unsupported block (including active wind detection or nonzero opaque
sensitivity) is rejected without sending. The trial does not establish general
firmware preservation, correlated refresh, or safe retry.

## Hardware observation

The owner reported that Liberty 5 Control displayed the corresponding mode after switching modes in Soundcore (Android 17, Liberty 5 firmware 3.90). The exact transitions, whether observation required reconnecting, and whether nondefault settings survived were not reported. This verifies read-side display in the observed cases, not writes or settings preservation.


In a subsequent MODE-01 hardware check, the owner reported **no newer
full state frame after switching ambient mode using an earbud control**.
This does not show whether a mode-only frame was sent: that build's
comparison only counted full state frames. The later checks below used an APK with mode-only observation support.

On the APK from `b59c9bb`, the owner reported that switching on the earbuds updated the displayed mode. The comparison screenshot showed Transparency → ANC, no differences in modeled settings, and unchanged wind detection. This is one observed transition on one device; other transitions, nondefault settings, and writes from Liberty 5 Control remain unverified.

The reverse transition (ANC → Transparency) on the same APK also showed no differences in modeled settings and unchanged wind detection. This confirms the read-only comparison in both directions for these observed samples, not app-originated writes or preservation of nondefault settings.

The owner later reported that physical switching works among all three modes.
This is a report of switching and read-side behavior, not a record of all six
ordered transitions, nondefault settings preservation, or app-originated writes.

[pin]: https://github.com/Oppzippy/OpenSCQ30/tree/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore

## First app-triggered hardware trial

With the signed test build from `db1b429`, the owner selected Transparency
while ANC was active. The earbuds switched and Liberty 5 Control displayed
the command-sent message, but its displayed mode stayed unchanged.
After disconnecting, the owner independently confirmed in Soundcore that
Transparency was active and that the checked subsettings were unchanged.

This is evidence for one successful ANC-to-Transparency trial, not for
all transitions or settings profiles. The unchanged display does not show
whether a post-write frame was absent, ignored, or not surfaced. Keep
the requested target distinct from observed state; do not silently
promote the target to an observation or retry the write automatically.

The trial now requests state once after the mode write on the same socket.
Only validated stream observations update the displayed mode; the read is
not treated as an acknowledgment, and neither command is retried.

In the signed retest build from `aebc1a2`, the owner confirmed that
selecting Transparency while ANC was active switched the earbuds and
updated the displayed mode in the same connection. This verifies the
visible behavior for that transition, not which frame caused the update
or whether the other transitions work. Settings preservation was checked
in the first trial, not rechecked in this retest.

The owner subsequently reported that further transitions using Liberty 5
Control buttons changed the earbuds, but the display remained stale until
reconnect. The owner confirmed reconnecting before each subsequent button
press, so the one-attempt-per-connection limit does not explain this behavior.
The first same-session update does not establish reliable live updates.

The owner also confirmed that switching with the earbuds' own controls
updates the app display correctly. This shows live reception and rendering
work for those changes; it does not identify which frames arrive after an
app-commanded change. Investigate the post-write readback path separately.

The next test build delays the existing one-shot readback by 400 ms after
the write completes, then rechecks the session before sending. This tests
whether the previous immediate readback was too early; the delay is not
a protocol guarantee. There is still no retry or optimistic mode update.

## Sequential switching in one connection

Only one write can be in flight. A newer validated mode observation matching
the selected mode re-enables buttons once the send path is idle, without
claiming a correlated acknowledgment. If no matching observation arrives,
**Оновити стан** sends a read-only request on the same connection. It does
not resend a mode command or unlock the buttons just because a request was
sent. A different observed mode remains visible without clearing the gate.

### Hardware acceptance for sequential switching

With the signed test build from `67811be`, the owner confirmed that
two successive mode changes worked without reconnecting or using manual
state refresh. This is a hardware smoke test of sequential switching;
it does not cover every transition or settings profile.
