package dev.boonya.libertycontrol.transport

import dev.boonya.libertycontrol.bluetooth.BondedDevices
import dev.boonya.libertycontrol.bluetooth.CandidateId
import java.io.IOException
import java.util.UUID

/** Raw socket seam, native only. close() must abort blocked connect/read/write. */
internal interface RfcommSocket {
    fun connect()
    fun read(buffer: ByteArray, offset: Int, length: Int): Int
    fun write(buffer: ByteArray, offset: Int, length: Int)
    fun close()
}

internal interface RfcommChannel : AutoCloseable {
    fun open()
    fun read(buffer: ByteArray, offset: Int = 0, length: Int = buffer.size - offset): Int
    fun write(buffer: ByteArray, offset: Int = 0, length: Int = buffer.size - offset)
    override fun close()
}

/**
 * One instance per owner. reserve() is non-blocking and gives the owner a close handle
 * before scheduling open(). Run open/read/write on I/O workers; run close on a different
 * worker that cannot be starved by those operations. The owner supplies deadlines and
 * stamps completions and serializes protocol exchanges; an open socket is not ready.
 *
 * serviceUuid has no default. Control requires a reviewed UUID; use a separate instance
 * for a transport-only experiment. Null fails closed.
 */
internal class RfcommTransport(
    private val devices: BondedDevices,
    private val serviceUuid: UUID?,
) {
    private val lock = Any()
    private var current: Channel? = null

    fun reserve(candidateId: CandidateId): RfcommChannel = synchronized(lock) {
        if (current != null) throw TransportFailure(TransportError.BUSY)
        val uuid = serviceUuid ?: throw TransportFailure(TransportError.PROFILE_UNVERIFIED)
        Channel(candidateId, uuid).also { current = it }
    }

    private fun retire(channel: Channel) {
        synchronized(lock) {
            if (current === channel) current = null
        }
    }

    private inner class Channel(
        private val candidateId: CandidateId,
        private val uuid: UUID,
    ) : RfcommChannel {
        private val stateLock = Any()
        private var started = false
        private var creating = false
        private var connected = false
        private var closed = false
        private var socket: RfcommSocket? = null

        override fun open() {
            devices.checkWorkerThread()
            synchronized(stateLock) {
                requireActive()
                if (started) throw TransportFailure(TransportError.BUSY)
                started = true
            }

            var succeeded = false
            try {
                val device = devices.resolve(candidateId)
                synchronized(stateLock) {
                    requireActive()
                    creating = true
                }

                var created: RfcommSocket? = null
                val registered = try {
                    device.createSecureRfcommSocket(uuid).also { created = it }
                } finally {
                    registerOrDispose(created)
                }
                checkActive()
                // The socket has been published for cancellation before connect can block.
                registered.connect()

                synchronized(stateLock) {
                    requireActive()
                    connected = true
                    succeeded = true
                }
            } catch (e: Exception) {
                throw classify(e, TransportError.TRANSPORT_FAILURE)
            } finally {
                if (!succeeded) closeAfterFailure()
            }
        }

        /** Reads at most length bytes. EOF terminates the channel, not a successful frame. */
        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            checkRange(buffer, offset, length)
            return transfer {
                val count = it.read(buffer, offset, length)
                if (count < 0) throw TransportFailure(TransportError.TRANSPORT_LOST)
                count
            }
        }

        override fun write(buffer: ByteArray, offset: Int, length: Int) {
            checkRange(buffer, offset, length)
            transfer { it.write(buffer, offset, length) }
        }

        private fun checkRange(buffer: ByteArray, offset: Int, length: Int) {
            require(offset in 0..buffer.size && length in 1..(buffer.size - offset))
        }

        private fun <T> transfer(operation: (RfcommSocket) -> T): T {
            devices.checkWorkerThread()
            val active = synchronized(stateLock) {
                requireActive()
                if (!connected) throw TransportFailure(TransportError.NOT_READY)
                checkNotNull(socket)
            }
            return try {
                val result = operation(active)
                checkActive()
                result
            } catch (e: Exception) {
                val failure = classify(e, TransportError.TRANSPORT_LOST)
                closeAfterFailure()
                throw failure
            }
        }

        private fun requireActive() {
            if (closed) throw TransportFailure(TransportError.CANCELLED)
        }

        private fun checkActive() = synchronized(stateLock) { requireActive() }

        private fun classify(error: Exception, ioError: TransportError): TransportFailure =
            synchronized(stateLock) {
                when {
                    closed -> TransportFailure(TransportError.CANCELLED)
                    error is TransportFailure -> error
                    error is SecurityException -> TransportFailure(TransportError.PERMISSION_DENIED)
                    error is IOException -> TransportFailure(ioError)
                    else -> TransportFailure(TransportError.INTERNAL)
                }
            }

        private fun registerOrDispose(created: RfcommSocket?) {
            val dispose = synchronized(stateLock) {
                creating = false
                if (closed) true else {
                    socket = created
                    false
                }
            }
            if (dispose) {
                // Cancellation happened during factory work. Retain the single-socket slot
                // until this late socket is closed; never pass it to connect().
                try {
                    closeSocketAndRetire(created)
                } catch (_: TransportFailure) {
                    // The retired attempt is already cancelled.
                }
            }
        }

        override fun close() {
            devices.checkWorkerThread()
            val owned = synchronized(stateLock) {
                if (closed) return
                closed = true
                if (creating) return // Factory worker disposes the late socket and releases the slot.
                socket.also { socket = null }
            }
            closeSocketAndRetire(owned)
        }

        private fun closeSocketAndRetire(owned: RfcommSocket?) {
            try {
                owned?.close()
            } catch (e: Exception) {
                throw when (e) {
                    is SecurityException -> TransportFailure(TransportError.PERMISSION_DENIED)
                    is IOException -> TransportFailure(TransportError.TRANSPORT_FAILURE)
                    else -> TransportFailure(TransportError.INTERNAL)
                }
            } finally {
                retire(this)
            }
        }

        private fun closeAfterFailure() {
            try {
                close()
            } catch (_: TransportFailure) {
                // Preserve the original failure; the slot is retired even if close fails.
            }
        }
    }
}
