package dev.boonya.libertycontrol.protocol

import dev.boonya.libertycontrol.transport.RfcommChannel
import dev.boonya.libertycontrol.transport.TransportError
import dev.boonya.libertycontrol.transport.TransportFailure
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

internal enum class ProtocolError(val wireCode: String) {
    PROFILE_UNVERIFIED("profileUnverified"),
    INCOMPATIBLE_PROFILE("incompatibleProfile"),
    INVALID_RESPONSE("invalidResponse"),
    BUSY("busy"),
}

/** Never include raw frames or identity strings in errors. */
internal class ProtocolFailure(val code: ProtocolError) : Exception(code.wireCode)
internal fun invalidResponse(): Nothing = throw ProtocolFailure(ProtocolError.INVALID_RESPONSE)

/**
 * Explicit integration input; PROTO-01 supplies no verified live profile.
 * The record must establish the exact service UUID, supported response layout and
 * that this one-request/one-response exchange is unambiguous (including refresh).
 * A repository reference or a device label alone is not that evidence.
 */
internal class VerifiedA3957Profile(val serviceUuid: UUID, val evidenceReference: String) {
    init {
        require(evidenceReference.isNotBlank())
    }
}

internal data class BatterySteps(val value: Int, val max: Int)
internal data class A3957Battery(val left: BatterySteps?, val right: BatterySteps?, val case: BatterySteps?)
internal enum class A3957Ambient { NORMAL, ANC, TRANSPARENCY }

internal data class A3957Status(
    val battery: A3957Battery?,
    val ambient: A3957Ambient?,
    val multipointEnabled: Boolean?,
)

/**
 * One reader for one already-open channel. Use the same verified profile's UUID
 * to construct the transport. Run on the owner's serialized I/O worker; timeouts
 * and cancellation must close the channel externally. Retire on any read failure.
 * Returning status does not bypass the owner's epoch/generation/socket checks.
 */
internal class A3957StatusReader(
    private val channel: RfcommChannel,
    private val verifiedProfile: VerifiedA3957Profile? = null,
) {
    private val reading = AtomicBoolean(false)
    private var retired = false // Access while holding reading.

    fun readStatus(): A3957Status {
        if (verifiedProfile == null) throw ProtocolFailure(ProtocolError.PROFILE_UNVERIFIED)
        if (!reading.compareAndSet(false, true)) throw ProtocolFailure(ProtocolError.BUSY)
        try {
            if (retired) throw TransportFailure(TransportError.NOT_READY)
            return exchange()
        } catch (e: Exception) {
            retired = true
            throw e
        } finally {
            reading.set(false)
        }
    }

    private fun exchange(): A3957Status {
        val decoder = InboundFrames()
        val chunk = ByteArray(512)
        channel.write(stateRequest())
        while (true) {
            val count = try {
                channel.read(chunk)
            } catch (e: TransportFailure) {
                if (e.code == TransportError.TRANSPORT_LOST && decoder.hasPartial) invalidResponse()
                throw e
            }
            if (count < 0 && !decoder.hasPartial) throw TransportFailure(TransportError.TRANSPORT_LOST)
            if (count !in 1..chunk.size) invalidResponse()
            var response: ByteArray? = null
            decoder.accept(chunk, count) { command, body ->
                if (command != STATE_COMMAND || response != null) invalidResponse()
                response = body
            }
            val body = response ?: continue
            if (decoder.hasPartial) invalidResponse() // Never carry pre-request bytes into the next read.
            return decodeState(body)
        }
    }

}

internal sealed interface A3957Observation {
    val modeBlock: ByteArray?

    data class Full(val status: A3957Status, override val modeBlock: ByteArray) : A3957Observation
    data class Hosts(val devices: List<A3957Host>, val startedAtNanos: Long) : A3957Observation {
        override val modeBlock: ByteArray? = null
    }
    data class Modes(val ambient: A3957Ambient?, override val modeBlock: ByteArray) : A3957Observation
}

/** Single experimental observation. The inbound opcode is shared with unsolicited state. */
internal fun observeA3957State(channel: RfcommChannel, sendRequest: Boolean, checkActive: () -> Unit) =
    streamA3957State(channel, sendRequest, checkActive, includeModeUpdates = false) { false }

/** One decoder per socket and at most one write. No request/reply association is inferred. */
internal fun streamA3957State(
    channel: RfcommChannel,
    sendRequest: Boolean,
    checkActive: () -> Unit,
    includeModeUpdates: Boolean,
    onObservation: (A3957Observation) -> Boolean,
) {
    val decoder = InboundFrames()
    val hosts = A3957HostParts()
    val chunk = ByteArray(512)
    var identified = false
    if (sendRequest) {
        checkActive()
        channel.write(stateRequest())
    }
    while (true) {
        checkActive()
        val count = channel.read(chunk)
        checkActive()
        if (count !in 1..chunk.size) invalidResponse()
        val observations = mutableListOf<A3957Observation>()
        decoder.accept(chunk, count) { command, body ->
            when (command) {
                STATE_COMMAND -> {
                    val status = decodeState(body)
                    identified = true
                    observations.add(A3957Observation.Full(status, body.copyOfRange(119, 126)))
                }
                HOSTS_COMMAND -> if (identified && includeModeUpdates) {
                    hosts.accept(body)?.let { observations.add(A3957Observation.Hosts(it, hosts.startedAtNanos)) }
                }
                MODE_UPDATE_COMMAND -> if (identified && includeModeUpdates) {
                    // The pinned A3957 v2 handler decodes these seven bytes at body offset zero.
                    if (body.size != 7) invalidResponse()
                    observations.add(A3957Observation.Modes(decodeAmbient(body.octet(0)), body))
                }
            }
        }
        for (observation in observations) {
            checkActive()
            if (!onObservation(observation)) return
        }
    }
}

private fun decodeAmbient(selector: Int): A3957Ambient? = when (selector) {
    0 -> A3957Ambient.ANC
    1 -> A3957Ambient.TRANSPARENCY
    2 -> A3957Ambient.NORMAL
    else -> null
}

private fun decodeState(body: ByteArray): A3957Status {
    if (body.size != 154) invalidResponse()
    checkFirmware(body)
    checkModelMarker(body)

    val left = body.batterySteps(2)
    val right = body.batterySteps(3)
    val case = body.batterySteps(37)
    return A3957Status(
        battery = if (left == null && right == null && case == null) null else A3957Battery(left, right, case),
        ambient = decodeAmbient(body.octet(119)),
        multipointEnabled = when (body.octet(130)) {
            0 -> false
            1 -> true
            else -> null
        },
    )
}

private fun checkFirmware(body: ByteArray) {
    fun present(at: Int): Boolean = (0..4).all { offset ->
        val byte = body.octet(at + offset)
        if (offset == 2) byte == '.'.code else byte in '0'.code..'9'.code
    }
    fun absent(at: Int): Boolean = (0..4).all { body.octet(at + it) == 0 } ||
        (0..4).all { body.octet(at + it) == 0xff }

    val left = present(6)
    val right = present(11)
    if (!(left && (right || absent(11)) || right && absent(6))) invalidResponse()
}

private fun checkModelMarker(body: ByteArray) {
    // Check the legacy model-bearing serial form in-place; never expose or store it.
    fun alnum(c: Int): Boolean = c in '0'.code..'9'.code ||
        c in 'A'.code..'Z'.code || c in 'a'.code..'z'.code
    fun hex(c: Int): Boolean = c in '0'.code..'9'.code ||
        c in 'A'.code..'F'.code || c in 'a'.code..'f'.code

    if (!(16..31).all { alnum(body.octet(it)) }) invalidResponse()
    if (!(20..31).all { hex(body.octet(it)) }) {
        throw ProtocolFailure(ProtocolError.PROFILE_UNVERIFIED)
    }
    fun hasPrefix(model: String): Boolean =
        model.indices.all { body.octet(16 + it) == model[it].code }

    when {
        hasPrefix("3957") -> return
        hasPrefix("3954") || hasPrefix("3955") -> throw ProtocolFailure(ProtocolError.INCOMPATIBLE_PROFILE)
        else -> throw ProtocolFailure(ProtocolError.PROFILE_UNVERIFIED)
    }
}

private fun ByteArray.batterySteps(at: Int): BatterySteps? =
    octet(at).takeIf { it in 0..9 }?.let { BatterySteps(value = it, max = 9) }
