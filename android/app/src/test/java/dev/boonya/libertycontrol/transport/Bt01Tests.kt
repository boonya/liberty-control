package dev.boonya.libertycontrol.transport

import dev.boonya.libertycontrol.bluetooth.AdapterAccess
import dev.boonya.libertycontrol.bluetooth.BluetoothAccess
import dev.boonya.libertycontrol.bluetooth.BondedDevice
import dev.boonya.libertycontrol.bluetooth.BondedDevices
import dev.boonya.libertycontrol.bluetooth.CandidateId
import dev.boonya.libertycontrol.bluetooth.ClassicBluetooth
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** Dependency-free JVM unit suite; run Bt01Tests.main with the three Android-free source files. */
internal object Bt01Tests {
    private val testUuid = UUID(1, 2) // Fake only; not a Liberty 5 service UUID.

    @JvmStatic
    fun main(args: Array<String>) {
        permissionAndAdapterFailures()
        opaqueIdsAndCurrentBond()
        failClosedWithoutUuid()
        openFailureRetiresSocket()
        rawIoEofAndPermissionRevocation()
        cancellationBeforeOpen()
        cancellationDuringFactory()
        closeUnblocksConnect()
        closeUnblocksRead()
        closeUnblocksWrite()
        closeFailureStillRetiresSlot()
    }

    private fun permissionAndAdapterFailures() {
        val rig = Rig()
        rig.platform.granted = false
        check(rig.directory.readAccess() == BluetoothAccess(false, AdapterAccess.UNKNOWN))
        expect(TransportError.PERMISSION_DENIED) { rig.directory.list() }
        check(rig.platform.adapterChecks == 0)
        rig.platform.granted = true
        rig.platform.adapter = AdapterAccess.UNAVAILABLE
        expect(TransportError.ADAPTER_UNAVAILABLE) { rig.directory.list() }
        rig.platform.adapter = AdapterAccess.OFF
        expect(TransportError.ADAPTER_OFF) { rig.directory.list() }
        check(rig.platform.enumerations == 0)
        rig.platform.adapter = AdapterAccess.ON
        rig.platform.permissionRace = true
        expect(TransportError.PERMISSION_DENIED) { rig.directory.list() }
    }

    private fun opaqueIdsAndCurrentBond() {
        val rig = Rig()
        val candidate = rig.directory.list().single()
        check(candidate.id.value != rig.device.nativeKey)
        check(candidate.label == "Bluetooth device")
        check(rig.directory.list().single() == candidate)
        check(rig.directory.remapNativeKey(rig.device.nativeKey) == candidate.id)
        check(BondedDevices(rig.platform).list().single().id != candidate.id)
        expect(TransportError.CANDIDATE_NOT_FOUND) {
            rig.transport.reserve(CandidateId(rig.device.nativeKey)).open()
        }
        val channel = rig.transport.reserve(candidate.id)
        rig.platform.devices = emptyList()
        expect(TransportError.CANDIDATE_NOT_FOUND) { channel.open() }
        check(rig.device.created == 0)
        check(rig.directory.remapNativeKey(rig.device.nativeKey) == null)
        rig.platform.devices = listOf(rig.device)
        check(rig.directory.list().single().id != candidate.id)
    }

    private fun failClosedWithoutUuid() {
        val rig = Rig()
        val transport = RfcommTransport(rig.directory, serviceUuid = null)
        expect(TransportError.PROFILE_UNVERIFIED) { transport.reserve(rig.id()) }
        check(rig.device.created == 0)
    }

    private fun openFailureRetiresSocket() {
        val socket = FakeSocket(onConnect = { throw IOException("native detail") })
        val rig = Rig { socket }
        val id = rig.id()
        expect(TransportError.TRANSPORT_FAILURE) { rig.transport.reserve(id).open() }
        check(socket.closes == 1)
        check(rig.device.lastUuid == testUuid)
        rig.transport.reserve(id).close()
    }

    private fun rawIoEofAndPermissionRevocation() {
        var reads = 0
        val socket = FakeSocket(
            onRead = { bytes, offset, _ ->
                if (++reads == 1) {
                    bytes[offset] = 42
                    1
                } else -1
            },
            onWrite = { bytes, offset, length ->
                check(length == 1 && bytes[offset] == 17.toByte())
            },
        )
        val rig = Rig { socket }
        val id = rig.id()
        val channel = rig.transport.reserve(id)
        expect(TransportError.NOT_READY) { channel.read(ByteArray(1)) }
        channel.open()
        expect(TransportError.BUSY) { rig.transport.reserve(id) }
        val buffer = ByteArray(3)
        check(channel.read(buffer, offset = 1, length = 2) == 1)
        check(buffer.contentEquals(byteArrayOf(0, 42, 0)))
        channel.write(byteArrayOf(0, 17), offset = 1, length = 1)
        expect(TransportError.TRANSPORT_LOST) { channel.read(buffer) }
        check(socket.closes == 1)
        channel.close()
        check(socket.closes == 1)

        val revoked = FakeSocket(onWrite = { _, _, _ -> throw SecurityException("native detail") })
        val other = Rig { revoked }
        val live = other.transport.reserve(other.id())
        live.open()
        expect(TransportError.PERMISSION_DENIED) { live.write(byteArrayOf(1)) }
        check(revoked.closes == 1)
    }

    private fun cancellationBeforeOpen() {
        val rig = Rig()
        val channel = rig.transport.reserve(rig.id())
        channel.close()
        expect(TransportError.CANCELLED) { channel.open() }
        check(rig.device.created == 0)
    }

    private fun cancellationDuringFactory() {
        val building = CountDownLatch(1)
        val returnSocket = CountDownLatch(1)
        val late = FakeSocket(onConnect = { error("Cancelled socket must not connect") })
        val rig = Rig {
            building.countDown()
            returnSocket.awaitBounded()
            late
        }
        val id = rig.id()
        val channel = rig.transport.reserve(id)
        val opening = worker { expect(TransportError.CANCELLED) { channel.open() } }
        try {
            building.awaitBounded()
            worker { channel.close() }.get(5, TimeUnit.SECONDS)
            expect(TransportError.BUSY) { rig.transport.reserve(id) }
        } finally {
            returnSocket.countDown()
        }
        opening.get(5, TimeUnit.SECONDS)
        check(late.closes == 1)
        // Stale close must not retire a newer owner slot.
        val next = rig.transport.reserve(id)
        channel.close()
        expect(TransportError.BUSY) { rig.transport.reserve(id) }
        next.close()
    }

    private fun closeUnblocksConnect() = cancelBlocked(
        socket = { block -> FakeSocket(onConnect = block) },
        operation = { open() },
    )

    private fun closeUnblocksRead() = cancelBlocked(
        socket = { block -> FakeSocket(onRead = { _, _, _ -> block() }) },
        prepare = { open() },
        operation = { read(ByteArray(1)) },
    )

    private fun closeUnblocksWrite() = cancelBlocked(
        socket = { block -> FakeSocket(onWrite = { _, _, _ -> block() }) },
        prepare = { open() },
        operation = { write(byteArrayOf(1)) },
    )

    private fun cancelBlocked(
        socket: (() -> Nothing) -> FakeSocket,
        prepare: RfcommChannel.() -> Unit = {},
        operation: RfcommChannel.() -> Unit,
    ) {
        val entered = CountDownLatch(1)
        val releasedByClose = CountDownLatch(1)
        val fake = socket {
            entered.countDown()
            releasedByClose.awaitBounded()
            throw IOException("closed socket")
        }
        fake.onClose = { releasedByClose.countDown() }
        val rig = Rig { fake }
        val id = rig.id()
        val channel = rig.transport.reserve(id)
        channel.prepare()
        val blocked = worker { expect(TransportError.CANCELLED) { channel.operation() } }
        entered.awaitBounded()
        expect(TransportError.BUSY) { rig.transport.reserve(id) }
        worker { channel.close() }.get(5, TimeUnit.SECONDS)
        blocked.get(5, TimeUnit.SECONDS)
        check(fake.closes == 1)
        rig.transport.reserve(id).close()
    }

    private fun closeFailureStillRetiresSlot() {
        val socket = FakeSocket().apply { onClose = { throw IOException("native detail") } }
        val rig = Rig { socket }
        val id = rig.id()
        val channel = rig.transport.reserve(id).apply { open() }
        expect(TransportError.TRANSPORT_FAILURE) { channel.close() }
        channel.close()
        check(socket.closes == 1)
        rig.transport.reserve(id).close()
    }

    private fun expect(code: TransportError, block: () -> Unit) {
        try {
            block()
        } catch (failure: TransportFailure) {
            check(failure.code == code) { "Expected ${code.wireCode}, got ${failure.code.wireCode}" }
            check(failure.cause == null && failure.message == code.wireCode)
            return
        }
        error("Expected ${code.wireCode}")
    }

    private fun CountDownLatch.awaitBounded() {
        check(await(5, TimeUnit.SECONDS)) { "Bluetooth worker did not reach its expected state" }
    }

    private fun worker(block: () -> Unit): FutureTask<Unit> =
        FutureTask<Unit> { block() }.also { task -> thread(isDaemon = true) { task.run() } }

    private class Rig(factory: () -> RfcommSocket = { FakeSocket() }) {
        val device = FakeDevice(factory)
        val platform = FakeBluetooth(listOf(device))
        val directory = BondedDevices(platform)
        val transport = RfcommTransport(directory, testUuid)
        fun id(): CandidateId = directory.list().single().id
    }

    private class FakeBluetooth(var devices: List<BondedDevice>) : ClassicBluetooth {
        var granted = true
        var adapter = AdapterAccess.ON
        var permissionRace = false
        var adapterChecks = 0
        var enumerations = 0
        override fun checkWorkerThread() = Unit
        override fun hasConnectPermission() = granted
        override fun adapterAccess(): AdapterAccess {
            adapterChecks++
            return adapter
        }
        override fun bondedDevices(): List<BondedDevice> {
            enumerations++
            if (permissionRace) throw SecurityException("native detail")
            return devices
        }
    }

    private class FakeDevice(private val factory: () -> RfcommSocket) : BondedDevice {
        override val nativeKey = "01:23:45:67:89:AB"
        override val label = "Device 01:23:45:67:89:ab"
        var created = 0
        var lastUuid: UUID? = null
        override fun createSecureRfcommSocket(serviceUuid: UUID): RfcommSocket {
            created++
            lastUuid = serviceUuid
            return factory()
        }
    }

    private class FakeSocket(
        private val onConnect: () -> Unit = {},
        private val onRead: (ByteArray, Int, Int) -> Int = { _, _, _ -> -1 },
        private val onWrite: (ByteArray, Int, Int) -> Unit = { _, _, _ -> },
    ) : RfcommSocket {
        var closes = 0
        var onClose: () -> Unit = {}
        override fun connect() = onConnect()
        override fun read(buffer: ByteArray, offset: Int, length: Int) = onRead(buffer, offset, length)
        override fun write(buffer: ByteArray, offset: Int, length: Int) = onWrite(buffer, offset, length)
        override fun close() {
            closes++
            onClose()
        }
    }
}
