# PROTO-01 · Soundcore Liberty 5 (A3957)

**Status: source-backed candidate, not hardware-verified.** Production has no
`VerifiedA3957Profile`. Missing verification returns `profileUnverified` before
protocol I/O; do not inject the test profile, a default UUID, or a guessed UUID
into BT-01. The parser and fixtures are independent Kotlin implementations;
no upstream code, capture bytes, serials, or addresses are included.

## Evidence at the pinned revision

All repository references are to [OpenSCQ30 at
`282fc22521a97f78f12f15e9a403dc27e09214c0`][pin]. The paths below are relative
to `lib/src/devices/soundcore/` unless stated otherwise.

| Fact | Evidence and scope |
| --- | --- |
| Candidate transport | [`common/device.rs`][device] chooses a matching discovered vendor RFCOMM UUID or falls back to SPP (`00001101-0000-1000-8000-00805f9b34fb`). [`lib/src/devices/soundcore.rs`][soundcore] defines the vendor UUID pattern `0cf12d31-fac3-4553-bd80-d6832e700000` under mask `ffffffff-ffff-ffff-ffff-fffffff00000`. The masked value is not proof of an advertised A3957 endpoint; neither choice is verified for BT-01's secure Android socket. |
| Candidate framing | [`common/packet.rs`][packet] and [`common/packet/checksum.rs`][checksum]: five direction bytes (request `08 ee 00 00 00`; device `09 ff 00 00 01`), two command bytes, unsigned 16-bit little-endian whole-frame length, body, then the low byte of the sum of all prior bytes. [`a3957.rs`][a3957] uses the default checksum-enabled config. A frame below 10 bytes or over our local 4096-byte cap is rejected; 4096 is not a device limit. |
| Candidate read | [`common/packet/outbound/request_state.rs`][request] sends `01 01` with no body. [`common/packet/inbound/state.rs`][inbound] and [`a3957/packets/inbound/state_update.rs`][state] use the same command for the inbound state. This is the **only** command emitted here; there is no generic command encoder, ACK, retry, polling or mutation. |
| Layout and discriminator | [`a3957.rs`][a3957] identifies the model handler and contains a parsed state example attributed to [issue #226][issue]. Its body is 154 bytes and contains the legacy serial form starting with ASCII `3957` at body offset 16 plus 12 hexadecimal characters. [`common/structures/serial_number.rs`][serial] describes the legacy four-digit model form and warns that other serial forms exist. A `01 01` reply, length, or a device name alone is not model evidence. The parser only accepts that one body layout with the marker and valid firmware fields. It recognizes the documented legacy `3954`/`3955` prefixes as incompatible if found in a structurally eligible response ([A3954][a3954], [A3955][a3955]); it does not claim to parse those models. Other well-formed serial shapes/prefixes are unverified, not proof of another model. The serial and firmware strings are never returned or logged. |

## Selected fields

Offsets are **zero-based within the 154-byte body**, not within the frame.

- Firmware fields at offsets 6 and 11 are five bytes each in `NN.NN` format.
  [The dual firmware parser][firmware] admits one all-zero or all-`ff` absent
  slot, not two. We check the structure without publishing firmware.
- Left/right battery levels at 2/3 and case at 37 follow [the A3957 state
  layout][state] and [battery structure][battery]. Upstream configures 10
  levels with a +1 offset for display; we keep raw `0..9` steps with
  `max: 9`, not percentages or offset display levels. Values outside this
  range have no supported interpretation. All three slots come from the same
  body; if all are unknown, the battery observation is null.
- Ambient mode at 119 is the first byte in [the A3957 sound mode
  structure][a3957modes]: [common enum][modes] 0 ANC, 1 transparency, 2 normal;
  other values are unknown.
- Multipoint enabled at 130 is the state field read by upstream's
  [boolean parser][bool]. Only 0/1 qualify as false/true here. Do not infer
  Multipoint off, support or a host list from missing or unknown values.
  No host query is implemented; host capability and host observations remain
  unknown/null. EQ, charging, ANC submodes and all other bytes are not decoded.

## Integration and correlation

`A3957StatusReader` consumes the owner-held, already-open `RfcommChannel`.
INT-01 uses the exact verified UUID for the transport, performs serialized
validation/refresh on the I/O worker, and owns deadline, close, and completion
stamps. No socket/readiness is owned by PROTO-01. Only timestamp and publish the
parsed observations once the current epoch, generation, operation, and
channel checks succeed. Retire and close on transport or protocol failure.
The reader rejects malformed frames, wrong commands, extra complete or partial
frames delivered in the response read, and a stream ending inside a frame. It
keeps one partial frame across split reads, but never carries bytes to another
exchange. There is one outstanding request; failure retires the reader, and
a concurrent read reports busy.

**Correlation is the unresolved hardware gate:** [`packet_io_controller.rs`][io]
matches by command, not by a transaction identifier, and the A3957 registers
a state-update handler for that same command. One outstanding request and
checking command/shape do not prove that the bytes were caused by this request:
queued/late same-command replies or unsolicited state updates arriving in
a separate read could be indistinguishable. A timing window or draining
buffered reads is not proof. Confirm on physical A3957 the service UUID, frame
layout, model discriminator, and a defensible correlation rule for both
initial validation **and repeated refresh** before creating a verified
profile. If live behavior makes this exchange ambiguous, keep it gated and
find a distinct, evidence-backed read exchange rather than silently accepting
the first structurally valid frame. A test pass is not G1 or a live-readiness
claim. Record sanitized evidence without raw serial/address/frame data.

## Synthetic checks (standalone JVM; no Android SDK or APK)

From the repository root with a JDK and Kotlin 2.x:
```sh
src=android/app/src
pkg=java/dev/boonya/libertycontrol
out=$(mktemp -d)
kotlinc "$src/main/$pkg/bluetooth/BondedDevices.kt" \
  "$src/main/$pkg/transport/"*.kt "$src/main/$pkg/protocol/"*.kt \
  "$src/test/$pkg/protocol/Proto01Tests.kt" -include-runtime -d "$out/proto01.jar"
java -cp "$out/proto01.jar" dev.boonya.libertycontrol.protocol.Proto01Tests
```

[pin]: https://github.com/Oppzippy/OpenSCQ30/tree/282fc22521a97f78f12f15e9a403dc27e09214c0
[device]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/device.rs
[soundcore]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore.rs
[packet]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/packet.rs
[checksum]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/packet/checksum.rs
[request]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/packet/outbound/request_state.rs
[inbound]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/packet/inbound/state.rs
[state]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/a3957/packets/inbound/state_update.rs
[a3957]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/a3957.rs
[a3954]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/a3954.rs
[a3955]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/a3955.rs
[issue]: https://github.com/Oppzippy/OpenSCQ30/issues/226
[serial]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/structures/serial_number.rs
[firmware]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/structures/firmware_version.rs
[battery]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/structures/battery.rs
[a3957modes]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/a3957/structures/sound_modes.rs
[modes]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/structures/sound_modes.rs
[bool]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/packet/parsing/basics.rs
[io]: https://github.com/Oppzippy/OpenSCQ30/blob/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore/common/packet/packet_io_controller.rs

### Experimental Multipoint list

The experimental session can send the empty-body A3957 host-list request
(`0B 01`, per the pinned OpenSCQ30 dual-connections module). The live
reader accepts host-list frames only after A3957 identification and
publishes only a complete, ordered list. Names and connection flags stay
in memory for the session; addresses and management commands are not
exposed. A complete empty list is distinct from an unknown list. Frames
are observations, not correlated replies.

The owner confirmed that the device names and connection statuses were
shown correctly on their Liberty 5 using the signed test APK from
commit `5d9441f` (Actions run `48676438015`). This verifies the list
as observed in that test, not all firmware versions or list layouts.

The experimental session also supports an explicitly confirmed Multipoint
connect (`0B 82`) or disconnect (`0B 81`) for a currently listed peer.
Its six address bytes are held only in the native live session; React Native
uses opaque IDs. A command triggers a delayed list read, and only an
observed list updates statuses. No forget command is provided. The screen
reads the list on entry and every 10 seconds in the foreground. App startup
tries the last successfully selected earbuds once, with manual fallback.
