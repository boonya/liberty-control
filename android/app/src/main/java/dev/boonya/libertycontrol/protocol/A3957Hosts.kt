package dev.boonya.libertycontrol.protocol

internal data class A3957Host(val name: String?, val connected: Boolean, val address: List<Byte> = emptyList())

/** One bounded, ordered multipart observation per stream. Never exposes peer addresses. */
internal class A3957HostParts(private val now: () -> Long = System::nanoTime) {
    private var total = 0
    private var next = 1
    var startedAtNanos = 0L
        private set
    private val devices = mutableListOf<A3957Host>()

    private fun reset() {
        total = 0
        next = 1
        devices.clear()
    }

    fun accept(body: ByteArray): List<A3957Host>? {
        if (body.size < 2) { reset(); return null }
        val count = body.octet(0)
        val index = body.octet(1)
        if (index == 1) {
            reset()
            if (count !in 1..16) return null
            total = count
            startedAtNanos = now()
        }
        if (count != total || index != next || index !in 1..count ||
            now() - startedAtNanos > 3_000_000_000L
        ) { reset(); return null }

        var cursor = 2
        while (cursor < body.size) {
            val remaining = body.size - cursor
            val declared = body.octet(cursor)
            if (remaining < 8 || declared < 8 || devices.size >= 32 ||
                (declared > remaining && (index != total || cursor != 2)) ||
                body.octet(cursor + 1) !in 0..1
            ) { reset(); return null }
            val end = cursor + minOf(remaining, declared)
            val beginName = cursor + 8
            var endName = beginName
            while (endName < end && body[endName].toInt() != 0) endName++
            val name = try {
                body.decodeToString(beginName, endName, throwOnInvalidSequence = true)
                    .filterNot { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() }
                    .trim().ifEmpty { null }
            } catch (_: java.nio.charset.CharacterCodingException) {
                reset()
                return null
            }
            devices.add(A3957Host(name, body.octet(cursor + 1) == 1, body.copyOfRange(cursor + 2, cursor + 8).toList()))
            cursor = end
        }
        next++
        if (index < total) return null
        return devices.toList().also { reset() }
    }
}
