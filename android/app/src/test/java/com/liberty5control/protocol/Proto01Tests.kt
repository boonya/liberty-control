package com.liberty5control.protocol

import com.liberty5control.transport.RfcommChannel
import com.liberty5control.transport.TransportError
import com.liberty5control.transport.TransportFailure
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
        println("PROTO-01 synthetic JVM checks passed")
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
