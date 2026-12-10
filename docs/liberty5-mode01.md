# MODE-01 · Ambient mode preservation (offline review)

**Decision: deferred.** The pinned reference describes how to construct
an A3957 mode-change packet, but does not establish that it preserves
all other sound-mode settings on firmware 3.90. No Kotlin planner,
encoder, transport path or mutation was added. The
[G1 smoke test](liberty5-g1-evidence.md) does not supply a verified,
fresh settings snapshot or any write evidence.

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
  Current PROTO-01 observations expose only the ambient selector from
  this block and cannot serve as a fresh full settings baseline.

## Next validation

1. Keep this app read-only. With separate owner approval, observe
   ordinary mode-only changes made in the official app on A3957 /
   firmware 3.90. Start with the G1 privacy and service-mapping
   procedures; keep captures local and report only sanitized facts.
   Record both directions of each relevant mode transition, including
   returns to the starting mode and representative nondefault ANC,
   transparency and wind-suppression settings. Compare the official
   outbound format with inbound state before and after each transition;
   identify which bytes/bits are echoed, omitted, normalized or
   transient. Check dormant settings after returning to their modes,
   not just the visible selector or an ACK.
2. Establish what constitutes fresh same-session state, acceptance
   versus rejection, and independent post-change confirmation. Separate
   replies from updates, duplicates and late frames; treat timeout or
   disconnect as an unknown outcome, not grounds for retry. Record
   unresolved variations rather than guessing defaults or injecting
   negative test packets into hardware.
3. If the evidence supports a bounded lossless transition, implement
   only an isolated pure Kotlin planner first. Use synthetic fixtures
   for supported transitions, no-op, truncation, unknown fields and
   stale/mismatched snapshots. Verify that only the selector changes
   among settings and reject anything outside the verified domain.
   Integration and owner-controlled app-write acceptance remain
   separate decisions.

## Hardware observation

The owner reported that Liberty 5 Control displayed the corresponding mode after switching modes in Soundcore (Android 17, Liberty 5 firmware 3.90). The exact transitions, whether observation required reconnecting, and whether nondefault settings survived were not reported. This verifies read-side display in the observed cases, not writes or settings preservation.

[pin]: https://github.com/Oppzippy/OpenSCQ30/tree/282fc22521a97f78f12f15e9a403dc27e09214c0/lib/src/devices/soundcore
