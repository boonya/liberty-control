package dev.boonya.libertycontrol.protocol

private val deviceHeader = intArrayOf(0x09, 0xff, 0x00, 0x00, 0x01)
private const val HEADER_SIZE = 9
private const val MIN_FRAME_SIZE = HEADER_SIZE + 1
internal const val MAX_FRAME_SIZE = 4096 // Local memory limit, not a wire limit.
internal const val STATE_COMMAND = 0x0101
internal const val MODE_UPDATE_COMMAND = 0x0601
internal const val HOSTS_COMMAND = 0x0b01

internal fun ByteArray.octet(index: Int): Int = this[index].toInt() and 0xff

private fun ByteArray.suffixChecksum(end: Int): Byte {
    var sum = 0
    for (index in 0 until end) sum += octet(index)
    return sum.toByte()
}

internal fun stateRequest(): ByteArray = readRequest(0x01)
internal fun hostsRequest(): ByteArray = readRequest(0x0b)

// Only the two allowlisted, empty-body read requests use this helper.
private fun readRequest(group: Byte): ByteArray =
    byteArrayOf(0x08, 0xee.toByte(), 0, 0, 0, group, 0x01, MIN_FRAME_SIZE.toByte(), 0, 0)
        .also { it[it.lastIndex] = it.suffixChecksum(it.lastIndex) }

internal fun hostConnectionRequest(address: List<Byte>, connect: Boolean): ByteArray {
    require(address.size == 6)
    val frame = readRequest(0x0b).copyOf(16)
    frame[6] = if (connect) 0x82.toByte() else 0x81.toByte()
    frame[7] = frame.size.toByte()
    address.toByteArray().copyInto(frame, 9)
    frame[15] = frame.suffixChecksum(15)
    return frame
}

/**
 * Offline wire-format fixture only. Do not send: the candidate has no verified
 * device/session provenance, and firmware preservation has not been established.
 */
internal fun encodeOfflineA3957ModeFrame(candidate: A3957ModeTransitionPlan.OfflineCandidate): ByteArray {
    val body = candidate.copyBlock()
    require(body.size == 7)
    val size = MIN_FRAME_SIZE + body.size
    val frame = byteArrayOf(0x08, 0xee.toByte(), 0, 0, 0, 0x06, 0x81.toByte(), size.toByte(), 0) +
        body + byteArrayOf(0)
    frame[frame.lastIndex] = frame.suffixChecksum(frame.lastIndex)
    return frame
}

/** Single-stream decoder; consumes complete frames synchronously and retains at most one partial frame. */
internal class InboundFrames {
    private val frame = ByteArray(MAX_FRAME_SIZE)
    private var used = 0
    private var expected = 0
    private var failed = false

    val hasPartial: Boolean get() = used != 0

    fun accept(chunk: ByteArray, count: Int, onFrame: (command: Int, body: ByteArray) -> Unit) {
        require(count in 0..chunk.size)
        if (failed) invalidResponse()
        for (index in 0 until count) {
            val value = chunk.octet(index)
            if (used < deviceHeader.size && value != deviceHeader[used]) reject()
            frame[used++] = value.toByte()
            if (used == HEADER_SIZE) {
                expected = frame.octet(7) or (frame.octet(8) shl 8)
                if (expected !in MIN_FRAME_SIZE..MAX_FRAME_SIZE) reject()
            }
            if (used == expected) {
                if (frame[used - 1] != frame.suffixChecksum(used - 1)) reject()
                val command = (frame.octet(5) shl 8) or frame.octet(6)
                val body = frame.copyOfRange(HEADER_SIZE, used - 1)
                used = 0
                expected = 0
                onFrame(command, body)
            }
        }
    }

    private fun reject(): Nothing {
        failed = true
        frame.fill(0)
        invalidResponse()
    }
}
