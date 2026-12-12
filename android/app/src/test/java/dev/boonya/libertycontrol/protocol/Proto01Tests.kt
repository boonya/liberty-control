package dev.boonya.libertycontrol.protocol

import dev.boonya.libertycontrol.transport.RfcommChannel
import dev.boonya.libertycontrol.transport.TransportError
import dev.boonya.libertycontrol.transport.TransportFailure
import java.util.UUID

/** Standalone JVM checks; all peer data below is synthetic, not a capture. */
internal object Proto01Tests {
    private val testProfile = VerifiedA3957Profile(UUID(1, 2), "synthetic exchange only")
    private val request = byteArrayOf(8, -18, 0, 0, 0, 1, 1, 10, 0, 2)
    private val expected = A3957Status(
        A3957Battery(BatterySteps(0, 9), BatterySteps(9, 9), BatterySteps(4, 9)),
        A3957Ambient.TRANSPARENCY,
        true,
    )

    @JvmStatic
    fun main(args: Array<String>) {
        val frame = fromPeer()
        check(stateRequest().contentEquals(request))
        failClosedBeforeIo()
        allSplitPoints(frame)
        decoderHandlesMergedFramesAndLittleEndianLength(frame)
        repeatedReadsAreNewExchanges(frame)
        unknownsAndModelDiscrimination()
        malformedResponses(frame)
        compareModeObservations()
        planOfflineModeTransitions()
        encodeOfflineModeFrame()
        multipointHosts()
        println("PROTO-01 synthetic JVM checks passed")
    }

    private fun multipointHosts() {
        val parts = A3957HostParts()
        fun entry(name: String, connected: Int): ByteArray =
            byteArrayOf((8 + name.length).toByte(), connected.toByte(), 1, 2, 3, 4, 5, 6) +
                name.encodeToByteArray()
        check(hostsRequest()[5] == 0x0b.toByte() && hostsRequest()[6] == 1.toByte())
        check(parts.accept(byteArrayOf(2, 2) + entry("PC", 0)) == null)
        check(parts.accept(byteArrayOf(2, 1) + entry("Phone", 1)) == null)
        check(parts.accept(byteArrayOf(2, 2) + entry("PC", 0)) ==
            listOf(A3957Host("Phone", true, listOf<Byte>(1, 2, 3, 4, 5, 6)),
                A3957Host("PC", false, listOf<Byte>(1, 2, 3, 4, 5, 6))))
        check(parts.accept(byteArrayOf(1, 1, 7)) == null)
        check(parts.accept(byteArrayOf(1, 1)) == emptyList<A3957Host>())
        val address = listOf<Byte>(1, 2, 3, 4, 5, 6)
        for ((connect, opcode) in listOf(true to 0x82, false to 0x81)) {
            val packet = hostConnectionRequest(address, connect)
            check(packet.size == 16 && packet.octet(5) == 0x0b && packet.octet(6) == opcode)
            check(packet.copyOfRange(9, 15).toList() == address)
            check(packet.last() == packet.dropLast(1).sumOf { it.toInt() and 0xff }.toByte())
        }
    }

    private fun encodeOfflineModeFrame() {
        val observation = byteArrayOf(0, 0x52, 1, 2, 1, 0, 3)
        val candidate = planOfflineA3957ModeTransition(observation, A3957Ambient.TRANSPARENCY)
        check(candidate is A3957ModeTransitionPlan.OfflineCandidate)
        val expected = byteArrayOf(8, -18, 0, 0, 0, 6, -127, 17, 0, 1, 0x52, 1, 2, 1, 0, 3, 0xe8.toByte())
        val frame = encodeOfflineA3957ModeFrame(candidate)
        check(frame.contentEquals(expected))
        frame.fill(0)
        check(encodeOfflineA3957ModeFrame(candidate).contentEquals(expected))
        check(stateRequest().contentEquals(request))
    }

    private fun planOfflineModeTransitions() {
        val modes = listOf(A3957Ambient.ANC, A3957Ambient.TRANSPARENCY, A3957Ambient.NORMAL)
        // Vary active and dormant settings independently of the selector.
        for (settings in listOf(
            byteArrayOf(0x10, 0, 0, 0, 0, 0),
            byteArrayOf(0x41, 1, 1, 0, 0, 3),
            byteArrayOf(0x52, 1, 2, 1, 0, 3),
        )) {
            for ((fromIndex, from) in modes.withIndex()) {
                for ((toIndex, to) in modes.withIndex()) {
                    val before = byteArrayOf(fromIndex.toByte()) + settings
                    val original = before.copyOf()
                    val plan = planOfflineA3957ModeTransition(before, to)
                    check(before.contentEquals(original))
                    if (from == to) {
                        check(plan == A3957ModeTransitionPlan.NoOp)
                        continue
                    }
                    check(plan is A3957ModeTransitionPlan.OfflineCandidate)
                    check(plan.from == from && plan.to == to)
                    val expected = byteArrayOf(toIndex.toByte()) + settings
                    val candidate = plan.copyBlock()
                    check(candidate.contentEquals(expected))
                    check(compareA3957Modes(before, candidate) ==
                        A3957ModeComparison.Compared(from, to, emptySet(), false))
                    before.fill(-1)
                    candidate.fill(-1)
                    check(plan.copyBlock().contentEquals(expected))
                }
            }
        }

        val valid = byteArrayOf(0, 0x52, 1, 2, 1, 0, 3)

        for (target in modes) {
            for (size in (0..6) + listOf(8, 14)) {
                check(planOfflineA3957ModeTransition(valid.copyOf(size), target) == A3957ModeTransitionPlan.Rejected.WRONG_LENGTH)
            }
            val unsupported = listOf(0 to 3, 1 to 0x02, 1 to 0x62, 1 to 0x53, 2 to 2, 3 to 3, 6 to 1) +
                (2..7).map { 4 to (1 or (1 shl it)) }
            for ((offset, value) in unsupported) {
                val input = valid.copyOf().also { it[offset] = value.toByte() }
                check(planOfflineA3957ModeTransition(input, target) == A3957ModeTransitionPlan.Rejected.UNSUPPORTED_ENCODING)
            }
            for (wind in listOf(2, 3)) {
                val input = valid.copyOf().also { it[4] = wind.toByte() }
                check(planOfflineA3957ModeTransition(input, target) == A3957ModeTransitionPlan.Rejected.WIND_DETECTION_ACTIVE)
            }
            for (sensitivity in 1..255) {
                val input = valid.copyOf().also { it[5] = sensitivity.toByte() }
                check(planOfflineA3957ModeTransition(input, target) == A3957ModeTransitionPlan.Rejected.OPAQUE_SENSITIVITY)
            }
        }
    }

    private fun compareModeObservations() {
        val anc = byteArrayOf(0, 0x52, 1, 2, 1, 0xa5.toByte(), 3)
        fun ByteArray.with(at: Int, value: Int) = copyOf().also { it[at] = value.toByte() }
        val blocks = listOf(anc, anc.with(0, 1), anc.with(0, 2))
        val modes = listOf(A3957Ambient.ANC, A3957Ambient.TRANSPARENCY, A3957Ambient.NORMAL)
        for ((i, before) in blocks.withIndex()) {
            for ((j, after) in blocks.withIndex()) {
                check(compareA3957Modes(before, after) ==
                    A3957ModeComparison.Compared(modes[i], modes[j], emptySet(), false))
            }
        }

        val normal = blocks[2]
        check(compareA3957Modes(anc, normal.with(4, 3)) ==
            A3957ModeComparison.Compared(A3957Ambient.ANC, A3957Ambient.NORMAL, emptySet(), true))
        check(compareA3957Modes(normal, normal.with(4, 3)) ==
            A3957ModeComparison.Compared(A3957Ambient.NORMAL, A3957Ambient.NORMAL, emptySet(), true))

        // Check all stable fields even when their parent mode is inactive.
        val settingChanges = listOf(
            Triple(1, 0x42, A3957ModeSetting.MANUAL_STRENGTH),
            Triple(1, 0x51, A3957ModeSetting.ADAPTIVE_STRENGTH),
            Triple(2, 0, A3957ModeSetting.TRANSPARENCY_PROFILE),
            Triple(3, 1, A3957ModeSetting.ANC_PROFILE),
            Triple(4, 2, A3957ModeSetting.WIND_SUPPRESSION),
            Triple(6, 0, A3957ModeSetting.TRANSPORTATION_PROFILE),
        )
        for ((offset, value, setting) in settingChanges) {
            check(compareA3957Modes(normal, normal.with(offset, value)) ==
                A3957ModeComparison.Compared(A3957Ambient.NORMAL, A3957Ambient.NORMAL,
                    setOf(setting), setting == A3957ModeSetting.WIND_SUPPRESSION))
        }

        val unsupported = listOf(0 to 3, 1 to 0x02, 1 to 0x62, 1 to 0x53, 2 to 2, 3 to 3, 6 to 1) +
            (2..7).map { 4 to (1 or (1 shl it)) }
        for ((offset, value) in unsupported) {
            val unknown = normal.with(offset, value)
            check(compareA3957Modes(anc, unknown) == A3957ModeComparison.Inconclusive.UNSUPPORTED_ENCODING)
            check(compareA3957Modes(unknown, anc) == A3957ModeComparison.Inconclusive.UNSUPPORTED_ENCODING)
            check(compareA3957Modes(unknown, unknown) == A3957ModeComparison.Inconclusive.UNSUPPORTED_ENCODING)
        }
        check(compareA3957Modes(anc, normal.with(5, 0)) ==
            A3957ModeComparison.Inconclusive.OPAQUE_SENSITIVITY_CHANGED)
        for (size in (0..6) + 8) {
            val wrongLength = anc.copyOf(size)
            check(compareA3957Modes(anc, wrongLength) == A3957ModeComparison.Inconclusive.WRONG_LENGTH)
            check(compareA3957Modes(wrongLength, anc) == A3957ModeComparison.Inconclusive.WRONG_LENGTH)
        }
    }

    private fun failClosedBeforeIo() {
        val socket = FakeChannel()
        expect(ProtocolError.PROFILE_UNVERIFIED) { A3957StatusReader(socket).readStatus() }
        check(socket.writes == 0 && socket.reads == 0)
    }

    private fun allSplitPoints(frame: ByteArray) {
        for (split in 1 until frame.size) {
            val socket = FakeChannel(frame.copyOfRange(0, split), frame.copyOfRange(split, frame.size))
            check(A3957StatusReader(socket, testProfile).readStatus() == expected)
            check(socket.writes == 1 && socket.reads == 2)
        }
        check(read(*frame.map { byteArrayOf(it) }.toTypedArray()) == expected)
    }

    private fun decoderHandlesMergedFramesAndLittleEndianLength(frame: ByteArray) {
        val opaque = ByteArray(287) { 0xa5.toByte() }
        val larger = fromPeer(opaque, firstOpcode = 3, secondOpcode = 12)
        val decoder = InboundFrames()
        val decoded = mutableListOf<Int>()
        val tail = larger.copyOfRange(8, larger.size)
        val merged = frame + larger.copyOfRange(0, 8)
        decoder.accept(merged, merged.size) { command, body ->
            decoded += command
            check(body.contentEquals(state()))
        }
        check(decoder.hasPartial)
        decoder.accept(tail, tail.size) { command, body ->
            decoded += command
            check(body.contentEquals(opaque))
        }
        check(!decoder.hasPartial && decoded == listOf(0x0101, 0x030c))
    }

    private fun repeatedReadsAreNewExchanges(frame: ByteArray) {
        val socket = FakeChannel(frame, fromPeer(state().also { it[119] = 2; it[130] = 0 }))
        val reader = A3957StatusReader(socket, testProfile)
        check(reader.readStatus() == expected)
        check(reader.readStatus() == expected.copy(ambient = A3957Ambient.NORMAL, multipointEnabled = false))
        check(socket.writes == 2 && socket.reads == 2)
    }

    private fun unknownsAndModelDiscrimination() {
        val partial = state().also {
            it[2] = 10
            it[37] = 0xff.toByte()
            it[119] = 0
            it[130] = 2
            it.fill(0xff.toByte(), 11, 16) // One documented absent firmware slot.
        }
        check(read(fromPeer(partial)) == A3957Status(
            A3957Battery(null, BatterySteps(9, 9), null), A3957Ambient.ANC, null,
        ))
        partial[3] = 0x80.toByte()
        partial[119] = 99
        check(read(fromPeer(partial)) == A3957Status(null, null, null))
        expect(ProtocolError.INCOMPATIBLE_PROFILE) { read(fromPeer(state("3955"))) }
        expect(ProtocolError.PROFILE_UNVERIFIED) { read(fromPeer(state("0000"))) }
        expect(ProtocolError.PROFILE_UNVERIFIED) { read(fromPeer(state("ABCD"))) }
        expect(ProtocolError.PROFILE_UNVERIFIED) {
            read(fromPeer(state().also { it[20] = 'Z'.code.toByte() }))
        }
        expect(ProtocolError.INVALID_RESPONSE) {
            read(fromPeer(state().also { it[16] = ' '.code.toByte() }))
        }
    }

    private fun malformedResponses(frame: ByteArray) {
        expect(ProtocolError.INVALID_RESPONSE) { read(fromPeer(secondOpcode = 2)) }
        expect(ProtocolError.INVALID_RESPONSE) { read(fromPeer(ByteArray(0))) }
        expect(ProtocolError.INVALID_RESPONSE) { read(fromPeer(ByteArray(153))) }
        expect(ProtocolError.INVALID_RESPONSE) { read(fromPeer(ByteArray(155))) }
        expect(ProtocolError.INVALID_RESPONSE) { read(fromPeer(state().also { it.fill(0, 6, 16) })) }
        expect(ProtocolError.INVALID_RESPONSE) { read(frame + frame) }
        expect(ProtocolError.INVALID_RESPONSE) { read(frame + frame.copyOf(3)) }
        expect(ProtocolError.INVALID_RESPONSE) { read(frame.copyOf(frame.size - 1)) }
        expect(ProtocolError.INVALID_RESPONSE) { read(frame.copyOf(4)) }
        expect(ProtocolError.INVALID_RESPONSE) { read(frame.copyOf().also { it[0] = 8 }) }
        expect(ProtocolError.INVALID_RESPONSE) { read(frame.copyOf().also { it[it.lastIndex]++ }) }
        expect(ProtocolError.INVALID_RESPONSE) { read(frame.copyOf().also { it[7] = 9 }) }
        expect(ProtocolError.INVALID_RESPONSE) { read(frame.copyOf().also { it[8] = 17 }) }
        val socket = FakeChannel(fromPeer(secondOpcode = 2), frame)
        val reader = A3957StatusReader(socket, testProfile)
        expect(ProtocolError.INVALID_RESPONSE) { reader.readStatus() }
        expectTransport(TransportError.NOT_READY) { reader.readStatus() }
        expectTransport(TransportError.TRANSPORT_LOST) { read() }
        check(socket.writes == 1)
    }

    private fun read(vararg parts: ByteArray) = A3957StatusReader(FakeChannel(*parts), testProfile).readStatus()

    private fun expect(code: ProtocolError, block: () -> Unit) {
        val result = runCatching(block).exceptionOrNull() as? ProtocolFailure
        check(result?.code == code) { "Expected ${code.wireCode}, got ${result?.code?.wireCode}" }
    }

    private fun expectTransport(code: TransportError, block: () -> Unit) {
        val result = runCatching(block).exceptionOrNull() as? TransportFailure
        check(result?.code == code) { "Expected ${code.wireCode}, got ${result?.code?.wireCode}" }
    }

    private fun state(model: String = "3957"): ByteArray = ByteArray(154).apply {
        this[2] = 0
        this[3] = 9
        "64.9701.28".encodeToByteArray().copyInto(this, 6)
        (model + "001122334455").encodeToByteArray().copyInto(this, 16)
        this[37] = 4
        this[119] = 1
        this[130] = 1
    }

    private fun fromPeer(body: ByteArray = state(), firstOpcode: Int = 1, secondOpcode: Int = 1): ByteArray {
        val size = 10 + body.size
        val data = byteArrayOf(9, -1, 0, 0, 1, firstOpcode.toByte(), secondOpcode.toByte(),
            size.toByte(), (size / 256).toByte()) + body
        return data + (data.sumOf { it.toInt() } % 256).toByte()
    }

    private class FakeChannel(vararg parts: ByteArray) : RfcommChannel {
        private val chunks = ArrayDeque(parts.toList())
        var writes = 0
            private set
        var reads = 0
            private set

        override fun open() = error("Reader must not open the owner channel")
        override fun close() = error("Reader must not close the owner channel")
        override fun write(buffer: ByteArray, offset: Int, length: Int) {
            check(buffer.copyOfRange(offset, offset + length).contentEquals(request))
            writes++
        }
        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            check(writes > 0)
            reads++
            val part = chunks.removeFirstOrNull() ?: throw TransportFailure(TransportError.TRANSPORT_LOST)
            check(part.size <= length)
            part.copyInto(buffer, offset)
            return part.size
        }
    }
}
