# G1 evidence runbook · A3957 / Android 17

The picker worked on Android 17 with firmware 3.90; it did not open a
control socket. The production Connect bridge still returns `profileUnverified`. The
transport check neither reads nor writes application data. The two
state observation modes are separately opt-in: one sends only the
source-backed read request; the other reads without sending any bytes.

## Optional app evidence: service UUID lookup only

In Liberty Control, open **Вибрати навушники**, select the already-bonded
headset, then tap **Перевірити UUID сервісів (SDP)**. Do not tap Connect as
part of this check. The app allows one lookup at a time and waits up to
15 seconds for the selected device's Android UUID broadcast; the app's timeout
does not cancel the underlying system operation. It displays the cache read
before the request separately from the UUIDs Android broadcasts afterward.
Missing data, an empty list, or a timeout is not proof that the headset has
no services. Results stay in the picker UI and are not logged or persisted
by the app.

The public [`fetchUuidsWithSdp()` API][android-sdp] leaves transport selection
to Android; forcing Classic is not available through that public API. The
system may initiate a Bluetooth link for service discovery, return cached
UUIDs, or deliver a broadcast from other outstanding work for the same
device. The broadcast has no per-request ID or freshness guarantee. It
provides no SDP Protocol Descriptor List, RFCOMM server channel or DLCI.
Do not infer a Classic endpoint or select a service to probe from this list.
SDP lookup does not open a control socket, send vendor packets or advance Ready.
G1 stays open until the independent evidence below is reviewed. Close Liberty 5
Control before taking the official-app trace; keep the two observations separate.

## Optional app evidence: experimental RFCOMM transport only

In the picker, explicitly select **your own already-bonded Liberty 5**.
Keep the official Soundcore app closed and wait for any SDP lookup to finish.
Tap **Запустити експериментальну перевірку RFCOMM** only if you want to open
a temporary Bluetooth connection. The app attempts one secure RFCOMM
connection for the exact experimental service UUID
`0cf12d31-fac3-4553-bd80-d6832e7b3957`. It does not choose from the SDP
results, retry automatically, fall back, read from or write to the socket,
or send vendor data. The socket is closed after the attempt.

The result is bounded to 10 seconds. Use **Скасувати перевірку RFCOMM**
to abort; leaving the picker or backgrounding the app also cancels it.
The app closes the socket to abort blocked connect and will not start
another attempt while cleanup is pending. A successful result means
Android opened and closed the RFCOMM socket, not that this is the official
app's endpoint or that A3957 commands or status were verified. Failure
or timeout does not establish that the service is absent. Record only the
outcome and the environment if useful; the app does not log or persist the
result, establish a control session, advance Ready or change the G1 gate.

### Observed transport evidence

The owner reported that the PR #7 experimental secure RFCOMM socket for
the UUID above opened and closed successfully on Android 17 / Liberty 5
firmware 3.90. This is a transport-only observation, not an official-app
SDP/channel mapping or a protocol result.

## Optional app evidence: experimental read-only A3957 state probe

Use the same picker, already-bonded headset and precautions as above.
Tap **Запустити експериментальне читання стану A3957**. The app attempts
one secure socket on the same exact UUID and sends one bodyless
`RequestState` (`01 01`), with no retries, fallback, acknowledgments,
peer enumeration, or mutating commands. A single 10-second deadline
covers open, write, read and cleanup outcome. The app closes the
socket on completion, timeout or cancellation and holds the diagnostic
slot until the worker and any cancellation cleanup exit. Leaving the
picker or backgrounding the app cancels the attempt.

Success reports only that a valid A3957 state frame was observed and
the socket closed. The parser checks framing, checksum, state layout
and model discriminator. A state may already have been queued on
socket open or arrive without any causal link to the request. Failure
means the probe did not establish a valid observation, not that the
service or state traffic is absent. No raw frames, identifiers or
decoded status fields are surfaced, logged or persisted. Record only the
outcome and environment. Normal Connect, the verified profile and Ready
remain unchanged.

### Observed state evidence

The owner reported a valid A3957 state observation using the PR #8
single-request probe (merged at `98fedd9`) on Android 17 / Liberty 5
firmware 3.90. This establishes that a parser-valid A3957 state frame
was observed on the experimental service, not that `RequestState`
caused it or that this is the official app's service. The owner separately reported a 10-second passive timeout
on Android 17 / firmware 3.90 with the PR #9 comparison. That negative
result does not rule out unsolicited state or prove request causality.

### Optional passive comparison (no request)

With the official app closed, select the same bonded Liberty 5 and first
tap **Запустити пасивне спостереження стану A3957**. The app opens its
own fresh secure RFCOMM socket for the exact UUID above, reads with the
same parser and sends no application bytes. This still opens a Bluetooth
connection; it is not passive radio monitoring. The same 10-second
deadline, close/cancellation rules and serialization apply. Wait for the
attempt to finish before separately running the single-request action
on another fresh socket; neither mode starts the other automatically.

- A valid passive observation shows that a valid state frame can arrive
  on this connection without a request from the probe. It does not show
  what caused the PR #8 frame or how often unsolicited state occurs.
- A passive timeout or any other negative result is inconclusive, even
  if the separate single-request run succeeds. Record only the mode,
  outcome and environment; neither mode changes the G1 gate or Ready.

## G1 split: experimental live read-only acceptance

**Owner-confirmed hardware smoke test (Android 17, Liberty 5 firmware
3.90):** The experimental view displayed left **8/9**, right **9/9**,
case **9/9**, ambient mode **Normal**, and **Multipoint on**. The host
list was **unknown**. The owner confirmed the fields disappeared after
tapping **Disconnect**. Exact Android build and tested APK commit/run
were not supplied with this report.

These are displayed values, not independently cross-checked readings.
This confirms only live read-only display and explicit Disconnect
clearing. Correlated refresh, later unsolicited updates, field accuracy,
Bluetooth-off handling, reconnect, effects on bonding or OS audio, and
settings writes were not verified in this report.

With the official app closed, select your already-bonded Liberty 5 and tap
**Підключити лише для читання (експериментально)**. This is separate from
the one-shot probes and from production Connect. It opens one secure
socket for the same exact candidate UUID and sends one `RequestState`.
The socket must open and yield a valid observation within 10 seconds.
It then listens for further validated frames on that same socket; it
does not poll, retry, refresh, enumerate peers, or change settings.
A quiet stream after the first frame does not guarantee fresh readings.
The display must say **Стан спостережено · лише читання (експериментально)**,
not Ready, and must not offer Refresh.

Record the signed APK commit/run, Android build and firmware. While
connected, compare left/right/case slots and step scale, ambient mode,
and the Multipoint toggle (not peers) with independent device evidence.
Use the official app separately, not concurrently. Record each field
as confirmed, mismatch, unknown, or not checked; a parser-valid frame
alone does not confirm field semantics. If an ordinary physical event
produces a later valid frame, check that the view tracks it. Silence
does not establish that observation is broken or that notifications
are unavailable. Verify that Disconnect clears the fields and leaves
bonding and OS audio alone; repeat with Bluetooth off, then check explicit
reconnect with no stale values. The app does not persist or log frames, identifiers or observations.
Record outstanding checks separately from the smoke test above.

The **correlated refresh / production Ready gate** remains separate:
require independently reviewed official service mapping and a reliable
reply discriminator across initial and repeated reads. The **mutation
gate** is separate and remains closed: require verified command semantics,
targeting, failure/acknowledgment behavior, and owner-approved controlled
hardware acceptance before implementing any settings write. See the
[MODE-01 offline review](liberty-control-mode01.md) for the preservation gaps.

## Why transport and observation are not proof of request causality

At the [pinned OpenSCQ30 revision][pin], `common/device.rs` chooses a
discovered UUID by a vendor mask or falls back to generic SPP. Neither
specifies the exact endpoint used on this phone and firmware. Do not try
the mask as a UUID or try the SPP fallback. The upstream A3957 startup
requests state and can additionally enumerate Multipoint peers, so it
is not a minimal evidence-collection harness; do not run it for this test.

`RequestState` is bodyless and uses `01 01`; inbound state uses that
same command. `packet_io_controller.rs` registers a waiter keyed by
command **before** sending and routes matching frames to that waiter.
Unmatched frames can go to the model's state-update handler. Thus the
reference's API returning a result is not proof of request causality.
Neither a fresh socket nor an A3957 layout match fixes this: a device
could send state on channel open or during the request. The source does
not establish that firmware 3.90 does this, either. No alternate read
command is established by this review. See [PROTO-01](liberty-control-protocol.md)
for the candidate framing, model discriminator and parser limitations.

## Owner: capture only an existing status-view session

1. Use your own already-bonded A3957. Keep Liberty Control closed.
   On Android, enable **Bluetooth HCI snoop log** in Developer options
   (use full capture if the phone offers levels); toggle Bluetooth off/on
   to start logging. Disconnect unrelated Bluetooth devices first if
   practical. Note the OS build, earbud firmware and official app version.
2. With the official Soundcore app not running, note a short baseline
   (e.g. 10 s) with the buds already connected to Android. Then open the
   official device status page and note when it opens. Do not change
   settings, play audio, trigger updates, or use undocumented UI/actions.
   Leave the page open and idle; note one ordinary physical event
   (e.g. seating one bud in the case while the other stays connected).
   If that closes the control stream, mark it as a reconnect rather than
   an idle sample. If the official UI has a status-only refresh, note two
   separate uses on the same connection; otherwise mark repeated refresh
   unavailable rather than assuming a screen revisit is a refresh.
   Close the app and repeat a fresh official-app connection. This
   observes existing official-app behavior, not a guarantee about what
   its startup sends. If it prompts for an update or configuration, stop.
3. On a trusted local machine with an authorized USB debugging connection,
   run `adb bugreport liberty-control-g1-local.zip` just after the session.
   Alternatively take a full bug report from Developer options and transfer
   it locally without a cloud share. Then disable snooping and restore
   the original debugging settings. Look inside the ZIP for
   `btsnoop_hci.log` (the path varies by build) and open it locally in
   Wireshark. If logs are missing or payloads are filtered, record
   `capture unavailable`; do not root the phone or bypass platform controls.
   Keep the ZIP/capture private and outside the repo; delete local copies
   once the sanitized report has been reviewed. Bug reports can contain
   unrelated traffic, identifiers and other private data.

## Reviewer: reduce the trace to facts, not packet dumps

- Use the SDP and RFCOMM dissectors on the target connection. Match the
  remote SDP service class UUID to the RFCOMM server channel in its
  Protocol Descriptor List, then match the opened data DLCI to that
  channel (account for the direction bit). Verify that the candidate
  request and state traffic is on that DLCI, not another RFCOMM stream
  or BLE GATT. Record the exact service UUID and channel only if the
  mapping is unambiguous and the UUID is service-level, not a peer
  identifier. Note observed link authentication/encryption separately:
  it does not by itself prove use of Android's secure socket API. If
  SDP was cached or absent, mark the mapping unresolved; obtain a fresh
  on-air SDP record on the bonded device and correlate it to the observed
  channel before reviewing any probe. Do not try a UUID to fill the gap.
- Reassemble the ordered RFCOMM data stream separately in each direction
  (HCI fragments and RFCOMM chunks are not vendor-frame boundaries).
  Check direction header, declared length and checksum using PROTO-01.
  Record whether the expected body size, model marker and firmware
  field shapes matched; never copy the serial or frame. Keep lines like
  `session A, +NN ms, TX/RX, command, length, checksum pass/fail, model match/unknown`.
  Include the counts of matching frames before any request on the same
  DLCI, during idle/physical-event windows, and after each request.
- A same-command, same-layout frame without a preceding request disproves
  command/shape-only correlation. A second same-command frame, a frame
  around a reconnect, or a gap in the capture must be annotated, not
  automatically assigned to the most recent request. No capture window
  can establish that unsolicited/late frames never occur. A timing
  pattern, valid checksum and echo of a constant command are not an
  independent discriminator.

## Decision and handoff

Submit only OS build, firmware, app version, tested run/commit as
applicable, service evidence, relative timings/counts, validation
booleans and remaining unknowns. Do not share ZIPs, traces, full
screenshots, MAC addresses, serials, socket handles or host IDs.

- **No exact official-app service mapping or no defensible reply
  discriminator:** no verified control path or request/reply claim.
  The opt-in probes above establish at most transport access and an
  uncorrelated state observation; they do not fill either evidence gap.
- **Exact mapping plus independently reviewed discriminator:** document
  precisely how it excludes unsolicited, duplicate and late responses
  across fresh connection and repeated refresh. A distinct read is worth
  considering only after source and physical evidence establish its
  endpoint, semantics, response format and correlation. Before a live
  diagnostic, require synthetic tests for pre-request unsolicited frames,
  in-flight unsolicited frames, late responses during the next request,
  duplicates, malformed/truncated frames and cancellation. The diagnostic
  remains opt-in, bounded, read-only and sanitized; production Ready needs
  separate review and hardware acceptance.

[pin]: https://github.com/Oppzippy/OpenSCQ30/tree/282fc22521a97f78f12f15e9a403dc27e09214c0

[android-sdp]: https://developer.android.com/reference/android/bluetooth/BluetoothDevice#fetchUuidsWithSdp()
