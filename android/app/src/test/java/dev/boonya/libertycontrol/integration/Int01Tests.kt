package dev.boonya.libertycontrol.integration

import dev.boonya.libertycontrol.bluetooth.AdapterAccess
import dev.boonya.libertycontrol.bluetooth.BondedDevice
import dev.boonya.libertycontrol.bluetooth.BondedDevices
import dev.boonya.libertycontrol.bluetooth.CandidateId
import dev.boonya.libertycontrol.bluetooth.ClassicBluetooth
import dev.boonya.libertycontrol.protocol.A3957Ambient
import dev.boonya.libertycontrol.protocol.A3957ModeComparison
import dev.boonya.libertycontrol.protocol.A3957ModeSetting
import dev.boonya.libertycontrol.protocol.VerifiedA3957Profile
import dev.boonya.libertycontrol.transport.RfcommSocket
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** Standalone JVM checks; neither the UUID nor the response fixture is from hardware. */
internal object Int01Tests {
    private val profile = VerifiedA3957Profile(UUID(1, 2), "synthetic INT-01 fixture")
    private val diagnosticUuid = UUID.fromString("0cf12d31-fac3-4553-bd80-d6832e7b3957")
    private val key = "00:11:22:33:44:55"

    @JvmStatic fun main(args: Array<String>) {
        productionGateAndPermission()
        diagnosticOnlyOpensAndCloses()
        diagnosticCancellationAndTimeout()
        experimentalStateObservation()
        experimentalStateReadTimeout()
        liveReadOnlyObservesAndClears()
        confirmedMultipointSwap()
        unpinnedMultipointAndTransfer()
        liveModeComparisonIsOptInAndSessionBound()
        ambientTrialCanContinueAfterObservation()
        liveModeUpdatesRequireIdentityAndPreserveUnrelatedObservations()
        malformedLiveModeUpdatesRetireStream()
        liveReadOnlyInitialObservationIsBounded()
        syntheticValidationAndInvalidation()
        switchClosesBeforeOpening()
        openTimeoutClosesAndUnblocks()
        refreshTimeoutClearsAndDisconnectPreempts()
        broadcastCancelsStaleList()
        println("INT-01 synthetic lifecycle checks passed")
    }

    private fun productionGateAndPermission() {
        val bt = Peer().apply { granted = false }
        val store = MemoryStore()
        val owner = LibertyControlOwner(BondedDevices(bt), store, null)
        check(snapshot(owner).bluetooth.permission == Permission.UNKNOWN)
        failure("permissionDenied", waitFor(owner::list))
        waitFor<Unit> { done -> owner.permissionRequested(Permission.DENIED) { done(Unit) } }
        check(snapshot(owner).bluetooth.permission == Permission.DENIED)
        waitFor<Unit> { done -> owner.permissionRequested(Permission.BLOCKED) { done(Unit) } }
        failure("permissionBlocked", waitFor(owner::list))
        bt.granted = true
        bt.enabled = false
        failure("adapterOff", waitFor(owner::list))
        bt.enabled = true
        val candidate = ok(waitFor(owner::list)).candidates.single()
        check(candidate.id.value != key && candidate.label == "Bluetooth device")
        failure("profileUnverified", waitFor { owner.connect(candidate.id, it) })
        val after = snapshot(owner)
        check(after.channel.phase == Phase.IDLE && after.profile == null && after.generation == 1L)
        check(after.channel.error?.code == "profileUnverified")
        check(waitFor(owner::disconnect) == ResultDto.Ok(after))
        failure("notReady", waitFor(owner::refresh))
        check(bt.sockets.isEmpty() && store.value == null)
    }

    private fun diagnosticOnlyOpensAndCloses() {
        val bt = Peer().apply { expectedUuid = diagnosticUuid; transportOnly = true }
        val store = MemoryStore()
        val owner = LibertyControlOwner(BondedDevices(bt), store, null)
        val id = candidate(owner)
        val before = snapshot(owner)
        val client = Any()
        failure("candidateNotFound", waitFor<ResultDto<Unit>> {
            owner.probeRfcomm(client, "unknown", CandidateId("stale"), it)
        })
        check(bt.sockets.isEmpty())
        ok(waitFor<ResultDto<Unit>> { owner.probeRfcomm(client, "valid", id, it) })
        val socket = bt.nextSocket()
        check(socket.opened.count == 0L && socket.closed.count == 0L)
        check(snapshot(owner) == before && store.value == null)
        failure("profileUnverified", waitFor { owner.connect(id, it) })
        check(bt.sockets.isEmpty())
    }

    private fun diagnosticCancellationAndTimeout() {
        for (cancel in listOf(true, false)) {
            val bt = Peer().apply { expectedUuid = diagnosticUuid; transportOnly = true; blockOpen = true }
            val deadlines = if (cancel) Deadlines() else Deadlines(openMs = 800)
            val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), null, deadlines)
            val id = candidate(owner)
            val before = snapshot(owner)
            val client = Any()
            val probe = start<ResultDto<Unit>> { owner.probeRfcomm(client, "first", id, it) }
            val socket = bt.nextSocket()
            socket.opened.waitDone()
            if (cancel) {
                owner.cancelRfcommProbe(Any(), "first")
                owner.cancelRfcommProbe(client, "stale")
                failure("busy", waitFor { owner.connect(id, it) })
                failure("busy", waitFor<ResultDto<Unit>> { owner.probeRfcomm(client, "second", id, it) })
                check(!probe.isDone)
                owner.cancelRfcommProbe(client, "first")
            }
            failure(if (cancel) "cancelled" else "timeout", probe.await())
            socket.closed.waitDone()
            socket.connectExited.waitDone()
            check(snapshot(owner) == before && bt.sockets.isEmpty())
        }
    }

    private fun experimentalStateObservation() {
        for (passive in listOf(true, false)) for (valid in listOf(true, false)) {
            val bt = Peer().apply { expectedUuid = diagnosticUuid }
            val store = MemoryStore()
            val owner = LibertyControlOwner(BondedDevices(bt), store, null)
            val id = candidate(owner)
            val before = snapshot(owner)
            val client = Any()
            val run = if (passive) owner::probeA3957Passive else owner::probeA3957State
            val probe = start<ResultDto<Unit>> { run(client, "state", id, it) }
            val socket = bt.nextSocket()
            if (!passive) {
                socket.nextWrite()
                check(socket.lastWrite?.contentEquals(byteArrayOf(8, -18, 0, 0, 0, 1, 1, 10, 0, 2)) == true)
            }
            socket.readEntered.waitDone()
            val other = if (passive) owner::probeA3957State else owner::probeA3957Passive
            failure("busy", waitFor<ResultDto<Unit>> { other(client, "other-mode", id, it) })
            failure("busy", waitFor<ResultDto<Unit>> { owner.probeRfcomm(client, "transport", id, it) })
            val frame = response()
            if (!valid) frame[frame.lastIndex] = (frame.last() + 1).toByte()
            socket.reads.add(frame.copyOfRange(0, 31))
            socket.reads.add(frame.copyOfRange(31, frame.size))
            if (valid) ok(probe.await()) else failure("invalidResponse", probe.await())
            socket.closed.waitDone()
            if (passive) check(socket.lastWrite == null)
            check(socket.writes.isEmpty() && bt.sockets.isEmpty())
            check(snapshot(owner) == before && store.value == null)
            failure("profileUnverified", waitFor { owner.connect(id, it) })
        }
    }

    private fun experimentalStateReadTimeout() {
        for (passive in listOf(true, false)) for (cancel in listOf(true, false)) {
            val bt = Peer().apply { expectedUuid = diagnosticUuid }
            val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), null,
                Deadlines(openMs = if (cancel) 5_000 else 800))
            val id = candidate(owner)
            val before = snapshot(owner)
            val client = Any()
            val run = if (passive) owner::probeA3957Passive else owner::probeA3957State
            val probe = start<ResultDto<Unit>> { run(client, "state", id, it) }
            val socket = bt.nextSocket()
            if (!passive) socket.nextWrite()
            socket.readEntered.waitDone()
            if (cancel) owner.cancelRfcommProbe(client, "state")
            val result = probe.await()
            failure(if (cancel) "cancelled" else "timeout", result)
            val expectedOperation = if (passive) Operation.A3957_PASSIVE_PROBE else Operation.A3957_STATE_PROBE
            check((result as ResultDto.Failed).error.operation == expectedOperation)
            socket.closed.waitDone()
            if (passive) check(socket.lastWrite == null)
            check(snapshot(owner) == before && socket.writes.isEmpty() && bt.sockets.isEmpty())
        }
    }

    private fun liveReadOnlyObservesAndClears() {
        val bt = Peer().apply { expectedUuid = diagnosticUuid }
        val store = MemoryStore()
        val owner = LibertyControlOwner(BondedDevices(bt), store, null)
        val id = candidate(owner)
        val advanced = CompletableFuture<Snapshot>()
        val detach = owner.observe {
            if (it.channel.phase == Phase.READ_ONLY_OBSERVED &&
                it.battery?.value?.left == BatteryReadingDto.Steps(8, 9)
            ) advanced.complete(it)
        }
        val result = start<ResultDto<Snapshot>> { owner.connectReadOnly(id, it) }
        val socket = bt.nextSocket()
        socket.nextWrite()
        check(socket.lastWrite?.contentEquals(byteArrayOf(8, -18, 0, 0, 0, 1, 1, 10, 0, 2)) == true)
        val update = response(left = 8, ambient = 2, multipoint = 1)
        // The second frame starts in the same chunk as the first one.
        socket.reads.add(response() + update.copyOfRange(0, 31))
        socket.reads.add(update.copyOfRange(31, update.size))
        val first = ok(result.await())
        check(first.channel.phase == Phase.READ_ONLY_OBSERVED && first.profile == null)
        check(first.channel.deviceName == null) // The default fake name is its MAC address.
        check(first.battery?.value?.left == BatteryReadingDto.Steps(3, 9))
        val second = advanced.await()
        check(second.revision > first.revision && second.generation == first.generation)
        check(second.ambient?.value == Ambient.NORMAL && second.multipoint.enabled?.value == true)
        check(second.multipoint.hosts == null)
        failure("notReady", waitFor(owner::refresh))
        failure("busy", waitFor { owner.connect(id, it) })
        failure("busy", waitFor<ResultDto<Unit>> { owner.probeRfcomm(Any(), "live", id, it) })
        store.saved.waitDone()
        check(socket.writes.isEmpty() && store.value == key)
        val directory = ok(waitFor(owner::list))
        val row = directory.candidates.single()
        check(directory.history == listOf(id) && row.id == id)
        check(row.displayAddress == key && id.value != key && !row.toString().contains(key))
        bt.enabled = false
        owner.systemChanged(adapterTurningOff = true)
        socket.closed.waitDone()
        socket.reads.add(update)
        val retired = snapshot(owner)
        check(retired.generation > first.generation && retired.channel.phase == Phase.IDLE)
        check(retired.battery == null && retired.ambient == null && retired.multipoint == MultipointDto())
        bt.enabled = true
        bt.bonded = false
        val unbonded = ok(waitFor(owner::list))
        check(unbonded.candidates.isEmpty() && unbonded.history.isEmpty())
        bt.bonded = true
        val rebonded = ok(waitFor(owner::list))
        check(rebonded.history == listOf(rebonded.candidates.single().id))
        check(rebonded.candidates.single().displayAddress == key)
        detach()
    }

    private fun ambientTrialCanContinueAfterObservation() {
        val bt = Peer().apply { expectedUuid = diagnosticUuid }
        val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), null)
        val connected = start<ResultDto<Snapshot>> { owner.connectReadOnly(candidate(owner), it) }
        val socket = bt.nextSocket()
        socket.nextWrite()
        socket.reads.add(response(ambient = 0, strengths = 0x20, wind = 0))
        val first = ok(connected.await())
        fun trial(target: Ambient, generation: Long = first.generation) = waitFor<String> {
            owner.tryAmbient(target, first.ownerEpoch, generation.toDouble(), it)
        }
        check(trial(Ambient.NORMAL, first.generation + 1) == "blocked")
        check(trial(Ambient.ANC) == "unchanged")
        check(socket.writes.isEmpty())
        check(trial(Ambient.TRANSPARENCY) == "sent")
        check(socket.writes.poll(5, TimeUnit.SECONDS) == 17)
        check(socket.writes.poll(5, TimeUnit.SECONDS) == 10)
        check(snapshot(owner).ambient?.value == Ambient.ANC)
        check(trial(Ambient.NORMAL) == "used" && socket.writes.isEmpty())
        check(!waitFor<Boolean> { owner.refreshAmbient(first.ownerEpoch, (first.generation + 1).toDouble(), it) })
        check(waitFor<Boolean> { owner.refreshAmbient(first.ownerEpoch, first.generation.toDouble(), it) })
        check(socket.writes.poll(5, TimeUnit.SECONDS) == 10 && socket.writes.isEmpty())
        check(snapshot(owner).awaitingMode == Ambient.TRANSPARENCY)
        val transparency = CompletableFuture<Snapshot>()
        val detach = owner.observe {
            if (it.ambient?.value == Ambient.TRANSPARENCY) transparency.complete(it)
        }
        socket.reads.add(response(ambient = 1, strengths = 0x20, wind = 0))
        val observed = transparency.await()
        check(observed.generation == first.generation && observed.awaitingMode == null)
        detach()
        check(trial(Ambient.NORMAL) == "sent")
        check(socket.writes.poll(5, TimeUnit.SECONDS) == 17)
        check(socket.writes.poll(5, TimeUnit.SECONDS) == 10)
        check(snapshot(owner).ambient?.value == Ambient.TRANSPARENCY)
        check(snapshot(owner).awaitingMode == Ambient.NORMAL)
        ok(waitFor(owner::disconnect))
        check(trial(Ambient.NORMAL) == "blocked")
    }

    private fun liveModeComparisonIsOptInAndSessionBound() {
        val bt = Peer().apply { expectedUuid = diagnosticUuid }
        val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), null, utcMillis = { 42L })
        val id = candidate(owner)
        val connected = start<ResultDto<Snapshot>> { owner.connectReadOnly(id, it) }
        val socket = bt.nextSocket()
        socket.nextWrite()
        socket.reads.add(response())
        val first = ok(connected.await())
        val client = Any()
        fun run(action: ModeAction, context: Snapshot = first, caller: Any = client) =
            waitFor<Boolean> { owner.modeDiagnostic(caller, action, context.ownerEpoch, context.generation.toDouble(), it) }
        fun diag() = snapshot(owner).modeDiagnostic
        fun receive(frame: ByteArray, left: Int) {
            val seen = CompletableFuture<Snapshot>()
            val detach = owner.observe {
                if (it.battery?.value?.left == BatteryReadingDto.Steps(left, 9)) seen.complete(it)
            }
            socket.reads.add(frame)
            check(seen.await().battery?.observedAtMs == 42L)
            detach()
        }

        check(diag() == null && !run(ModeAction.COMPARE))
        check(run(ModeAction.CAPTURE) && diag() == ModeDiagnostic.BaselineSaved)
        check(!run(ModeAction.CLEAR, caller = Any()))
        check(run(ModeAction.COMPARE) && diag() == ModeDiagnostic.NoNewerFrame)
        // The newest frame wins, not an earlier unread update in the stream.
        receive(response(left = 4, ambient = 1), 4)
        receive(response(left = 5, ambient = 2, strengths = 0x20, wind = 2), 5)
        check(run(ModeAction.COMPARE))
        check(diag() == ModeDiagnostic.Summary(A3957ModeComparison.Compared(
            A3957Ambient.ANC, A3957Ambient.NORMAL, setOf(A3957ModeSetting.MANUAL_STRENGTH), true,
        )))
        check(run(ModeAction.COMPARE) && diag() == ModeDiagnostic.NoNewerFrame)
        // A new frame with identical mode bytes and the same clock reading is still an observation.
        receive(response(left = 6, ambient = 2, strengths = 0x20, wind = 2), 6)
        check(run(ModeAction.COMPARE))
        check(diag() == ModeDiagnostic.Summary(A3957ModeComparison.Compared(
            A3957Ambient.NORMAL, A3957Ambient.NORMAL, emptySet(), false,
        )))
        receive(response(left = 7, wind = 4), 7)
        check(run(ModeAction.COMPARE))
        check(diag() == ModeDiagnostic.Summary(A3957ModeComparison.Inconclusive.UNSUPPORTED_ENCODING))
        check(run(ModeAction.CLEAR) && diag() == null)
        check(run(ModeAction.CAPTURE))
        owner.clearModeDiagnostic(client)
        check(diag() == null && !run(ModeAction.COMPARE))
        check(run(ModeAction.CAPTURE))
        check(socket.writes.isEmpty())
        ok(waitFor(owner::disconnect))
        check(diag() == null && !run(ModeAction.CAPTURE))

        val reconnected = start<ResultDto<Snapshot>> { owner.connectReadOnly(id, it) }
        val other = bt.nextSocket()
        other.nextWrite()
        other.reads.add(response())
        val fresh = ok(reconnected.await())
        check(!run(ModeAction.CAPTURE) && diag() == null)
        check(run(ModeAction.CAPTURE, fresh))
        // A malformed frame retires the stream and must not become a comparison sample.
        val bad = response().also { it[it.lastIndex] = (it.last() + 1).toByte() }
        other.reads.add(bad)
        other.closed.waitDone()
        check(diag() == null && !run(ModeAction.CAPTURE, fresh) && other.writes.isEmpty())
    }

    private fun liveModeUpdatesRequireIdentityAndPreserveUnrelatedObservations() {
        val bt = Peer().apply { expectedUuid = diagnosticUuid }
        val clock = AtomicInteger(100)
        val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), null, utcMillis = { clock.incrementAndGet().toLong() })
        val id = candidate(owner)
        val connected = start<ResultDto<Snapshot>> { owner.connectReadOnly(id, it) }
        val socket = bt.nextSocket()
        socket.nextWrite()
        // An update before the full frame must neither finish validation nor populate latest.
        socket.reads.add(modeUpdate(2) + response())
        val first = ok(connected.await())
        check(first.ambient?.value == Ambient.ANC && first.battery?.value?.left == BatteryReadingDto.Steps(3, 9))
        val client = Any()
        fun run(action: ModeAction) =
            waitFor<Boolean> { owner.modeDiagnostic(client, action, first.ownerEpoch, first.generation.toDouble(), it) }
        check(run(ModeAction.CAPTURE))
        check(run(ModeAction.COMPARE) && snapshot(owner).modeDiagnostic == ModeDiagnostic.NoNewerFrame)

        val modes = CompletableFuture<Snapshot>()
        val full = CompletableFuture<Snapshot>()
        val last = CompletableFuture<Snapshot>()
        val detach = owner.observe {
            if (it.channel.phase == Phase.READ_ONLY_OBSERVED) {
                when (it.ambient?.value) {
                    Ambient.TRANSPARENCY -> modes.complete(it)
                    Ambient.NORMAL -> full.complete(it)
                    Ambient.ANC -> if (it.battery?.value?.left == BatteryReadingDto.Steps(8, 9)) last.complete(it) else Unit
                    null -> Unit
                }
            }
        }
        val split = modeUpdate(1)
        socket.reads.add(split.copyOfRange(0, 12))
        socket.reads.add(split.copyOfRange(12, split.size))
        val second = modes.await()
        check(second.ambient!!.observedAtMs > first.ambient!!.observedAtMs)
        check(second.battery == first.battery && second.multipoint == first.multipoint)
        check(run(ModeAction.COMPARE))
        check(snapshot(owner).modeDiagnostic == ModeDiagnostic.Summary(A3957ModeComparison.Compared(
            A3957Ambient.ANC, A3957Ambient.TRANSPARENCY, emptySet(), false,
        )))

        socket.reads.add(response(left = 8, ambient = 2, multipoint = 1) + modeUpdate(0, strengths = 0x20))
        val fullSnapshot = full.await()
        val latest = last.await()
        check(fullSnapshot.battery?.value?.left == BatteryReadingDto.Steps(8, 9))
        check(fullSnapshot.multipoint.enabled?.value == true)
        check(latest.battery == fullSnapshot.battery && latest.multipoint == fullSnapshot.multipoint)
        check(latest.ambient!!.observedAtMs > fullSnapshot.ambient!!.observedAtMs)
        check(run(ModeAction.COMPARE))
        check(snapshot(owner).modeDiagnostic == ModeDiagnostic.Summary(A3957ModeComparison.Compared(
            A3957Ambient.TRANSPARENCY, A3957Ambient.ANC, setOf(A3957ModeSetting.MANUAL_STRENGTH), false,
        )))
        check(socket.writes.isEmpty())
        detach()
        ok(waitFor(owner::disconnect))
    }

    private fun malformedLiveModeUpdatesRetireStream() {
        val badChecksum = modeUpdate(1).also { it[it.lastIndex] = (it.last() + 1).toByte() }
        for (frame in listOf(badChecksum, modeUpdate(1, size = 6), modeUpdate(1, size = 8))) {
            val bt = Peer().apply { expectedUuid = diagnosticUuid }
            val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), null)
            val id = candidate(owner)
            val connected = start<ResultDto<Snapshot>> { owner.connectReadOnly(id, it) }
            val socket = bt.nextSocket()
            socket.nextWrite()
            socket.reads.add(response())
            ok(connected.await())
            val published = CompletableFuture<Unit>()
            val detach = owner.observe { if (it.ambient?.value == Ambient.TRANSPARENCY) published.complete(Unit) }
            socket.reads.add(frame)
            socket.closed.waitDone()
            val retired = snapshot(owner)
            check(retired.channel.phase == Phase.IDLE && retired.ambient == null)
            check(!published.isDone && socket.writes.isEmpty())
            detach()
        }
    }

    private fun confirmedMultipointSwap() {
        for (scenario in listOf("success", "phone inactive", "secondary changed", "no vacancy", "partial vacancy")) {
            val bt = Peer().apply { expectedUuid = diagnosticUuid }
            val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), null)
            val earbud = candidate(owner)
            val connecting = start<ResultDto<Snapshot>> { owner.connectReadOnly(earbud, it) }
            val socket = bt.nextSocket()
            socket.nextWrite()
            socket.reads.add(response(multipoint = 1))
            val connected = ok(connecting.await())
            val before = start<Snapshot> { complete ->
                owner.observe { if (it.multipoint.hosts != null) complete(it) }
            }
            socket.reads.add(hostsFrame(intArrayOf(1, 1, 0)))
            val hosts = before.await().multipoint.hosts!!.value
            val phone = hosts.single { it.label == "Phone" }.id
            val secondary = hosts.single { it.label == "Desktop" }.id
            val target = hosts.single { it.label == "Laptop" }.id
            check(waitFor<Boolean> { owner.markThisPhone(connected.ownerEpoch, connected.generation.toDouble(), phone, it) })
            check(!waitFor<Boolean> { owner.markThisPhone(connected.ownerEpoch, connected.generation.toDouble(), phone, it) })
            val switching = start<Boolean> {
                owner.setHostConnection(connected.ownerEpoch, connected.generation.toDouble(), target, true, secondary, it)
            }
            socket.nextWrite()
            check(socket.lastWrite!![5].toInt() == 0x0b)
            val latest = when (scenario) {
                "phone inactive" -> intArrayOf(0, 1, 0)
                "secondary changed" -> intArrayOf(1, 0, 0)
                else -> intArrayOf(1, 1, 0)
            }
            socket.reads.add(hostsFrame(latest))
            if (scenario == "phone inactive" || scenario == "secondary changed") {
                check(!switching.await() && socket.writes.isEmpty())
            } else {
                check(socket.writes.poll(5, TimeUnit.SECONDS) == 16)
                check(socket.lastWrite!![6].toInt() and 255 == 0x81 && socket.lastWrite!![9].toInt() == 2)
                socket.nextWrite()
                socket.reads.add(when (scenario) {
                    "no vacancy" -> hostsFrame(intArrayOf(1, 1, 0))
                    "partial vacancy" -> hostsFrame(intArrayOf(1, 0, 0), count = 2)
                    else -> hostsFrame(intArrayOf(1, 0, 0))
                })
                if (scenario == "success") {
                    check(socket.writes.poll(5, TimeUnit.SECONDS) == 16)
                    check(socket.lastWrite!![6].toInt() and 255 == 0x82 && socket.lastWrite!![9].toInt() == 3)
                    socket.nextWrite()
                    socket.reads.add(hostsFrame(intArrayOf(1, 0, 1)))
                    check(switching.await() && socket.writes.isEmpty())
                } else check(!switching.await() && socket.writes.isEmpty())
            }
            ok(waitFor(owner::disconnect))
        }
    }

    private fun unpinnedMultipointAndTransfer() {
        val bt = Peer().apply { expectedUuid = diagnosticUuid }
        val store = MemoryStore()
        val owner = LibertyControlOwner(BondedDevices(bt), store, null)
        val earbud = candidate(owner)
        fun connect(): Pair<Snapshot, Socket> {
            val connecting = start<ResultDto<Snapshot>> { owner.connectReadOnly(earbud, it) }
            val socket = bt.nextSocket()
            socket.nextWrite()
            socket.reads.add(response(multipoint = 1))
            val connected = ok(connecting.await())
            return connected to socket
        }
        fun initialHosts(socket: Socket, bits: IntArray): List<HostDto> {
            val next = CompletableFuture<List<HostDto>>()
            val detach = owner.observe { it.multipoint.hosts?.value?.let(next::complete) }
            socket.reads.add(hostsFrame(bits))
            return next.await().also { detach() }
        }
        val (connected, socket) = connect()
        val phoneOnly = intArrayOf(1, 0, 0)
        val phoneAndDesktop = intArrayOf(1, 1, 0)
        val hosts = initialHosts(socket, phoneOnly)
        val phone = hosts.single { it.label == "Phone" }.id
        val desktop = hosts.single { it.label == "Desktop" }.id
        val laptop = hosts.single { it.label == "Laptop" }.id
        fun mark(id: HostId) = waitFor<Boolean> {
            owner.markThisPhone(connected.ownerEpoch, connected.generation.toDouble(), id, it)
        }
        fun command(id: HostId, turnOn: Boolean, secondary: HostId? = null, generation: Double = connected.generation.toDouble()) =
            start<Boolean> { owner.setHostConnection(connected.ownerEpoch, generation, id, turnOn, secondary, it) }
        fun observeForCommand(bits: IntArray) {
            socket.nextWrite()
            check(socket.lastWrite!![5].toInt() == 0x0b)
            socket.reads.add(hostsFrame(bits))
        }
        fun expectWrite(opcode: Int, addressPrefix: Int) {
            check(socket.writes.poll(5, TimeUnit.SECONDS) == 16)
            check(socket.lastWrite!![6].toInt() and 255 == opcode && socket.lastWrite!![9].toInt() == addressPrefix)
        }

        check(!command(desktop, true, generation = connected.generation.toDouble() - 1).await() && socket.writes.isEmpty())
        val last = command(phone, false)
        observeForCommand(phoneOnly)
        check(!last.await() && socket.writes.isEmpty())
        val added = command(desktop, true)
        observeForCommand(phoneOnly)
        expectWrite(0x82, 2)
        observeForCommand(phoneAndDesktop)
        check(added.await())
        val guessedSwap = command(laptop, true, desktop)
        observeForCommand(phoneAndDesktop)
        check(!guessedSwap.await() && socket.writes.isEmpty())
        val manualDisconnect = command(desktop, false)
        observeForCommand(phoneAndDesktop)
        expectWrite(0x81, 2)
        observeForCommand(phoneOnly)
        check(manualDisconnect.await())
        check(mark(phone))
        check(!mark(desktop)) // It is known but not connected.
        val protectedDisconnect = command(phone, false)
        observeForCommand(phoneOnly)
        check(!protectedDisconnect.await() && socket.writes.isEmpty())
        val addForTransfer = command(desktop, true)
        observeForCommand(phoneOnly)
        expectWrite(0x82, 2)
        observeForCommand(phoneAndDesktop)
        check(addForTransfer.await())
        val protectedWhileFull = command(phone, false)
        observeForCommand(phoneAndDesktop)
        check(!protectedWhileFull.await() && socket.writes.isEmpty())
        store.rejectPhoneTagWrites = true
        check(!mark(desktop))
        check(snapshot(owner).multipoint.hosts!!.value.single { it.thisPhone }.id == phone)
        store.rejectPhoneTagWrites = false
        check(mark(desktop))
        check(snapshot(owner).multipoint.hosts!!.value.single { it.thisPhone }.id == desktop)
        ok(waitFor(owner::disconnect))
        val (_, reconnectedSocket) = connect()
        check(initialHosts(reconnectedSocket, phoneAndDesktop).single { it.thisPhone }.label == "Desktop")
        ok(waitFor(owner::disconnect))
    }

    private fun hostsFrame(connected: IntArray, count: Int = 1): ByteArray {
        var body = byteArrayOf(count.toByte(), 1)
        listOf("Phone", "Desktop", "Laptop").forEachIndexed { index, name ->
            body += byteArrayOf((8 + name.length).toByte(), connected[index].toByte(), (index + 1).toByte(), 2, 3, 4, 5, 6)
            body += name.encodeToByteArray()
        }
        val data = byteArrayOf(9, -1, 0, 0, 1, 0x0b, 1, (body.size + 10).toByte(), 0) + body
        return data + data.sumOf { it.toInt() }.toByte()
    }

    private fun liveReadOnlyInitialObservationIsBounded() {
        for (cancel in listOf(true, false)) {
            val bt = Peer().apply { expectedUuid = diagnosticUuid }
            val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), null,
                Deadlines(openMs = if (cancel) 5_000 else 800))
            val id = candidate(owner)
            val result = start<ResultDto<Snapshot>> { owner.connectReadOnly(id, it) }
            val socket = bt.nextSocket()
            socket.nextWrite()
            socket.readEntered.waitDone()
            if (cancel) ok(waitFor(owner::disconnect))
            failure(if (cancel) "cancelled" else "timeout", result.await())
            socket.closed.waitDone()
            check(snapshot(owner).let { it.channel.phase == Phase.IDLE && it.battery == null })
            check(socket.writes.isEmpty())
        }
    }

    private fun syntheticValidationAndInvalidation() {
        val bt = Peer()
        val store = MemoryStore()
        val owner = LibertyControlOwner(BondedDevices(bt), store, profile, utcMillis = { 1234 })
        val events = LinkedBlockingQueue<Snapshot>()
        val detach = owner.observe { events.add(it) }
        check(events.poll(5, TimeUnit.SECONDS)?.revision == 0L)
        val candidate = candidate(owner)
        val connect = start<ResultDto<Snapshot>> { owner.connect(candidate, it) }
        val first = bt.nextSocket()
        first.nextWrite()
        val waiting = snapshot(owner)
        check(waiting.channel.phase == Phase.VALIDATING && waiting.profile == null)
        failure("busy", waitFor { owner.connect(candidate, it) })
        first.reads.add(response())
        val ready = ok(connect.await())
        check(ready.channel.phase == Phase.READY && ready.profile?.validatedAtMs == 1234L)
        check(ready.battery?.value?.left == BatteryReadingDto.Steps(3, 9))
        check(ready.multipoint.enabled?.value == false && ready.multipoint.hosts == null)
        store.saved.waitDone()

        val refresh = start(owner::refresh)
        first.nextWrite()
        failure("busy", waitFor(owner::refresh))
        bt.granted = false
        val invalidated = snapshot(owner)
        failure("cancelled", refresh.await())
        first.closed.waitDone()
        check(invalidated.generation > ready.generation && invalidated.revision > ready.revision)
        check(invalidated.channel.phase == Phase.IDLE)
        check(invalidated.profile == null && invalidated.battery == null && invalidated.ambient == null)
        check(invalidated.multipoint == MultipointDto())
        check(ok(waitFor(owner::disconnect)) == invalidated)
        detach()
        detach()
        snapshot(owner) // Fence past listener removal.
        events.clear()
        bt.granted = true
        snapshot(owner)
        check(events.isEmpty())

        val restarted = LibertyControlOwner(BondedDevices(bt), store, null)
        val remapped = candidate(restarted)
        val hint = waitFor(restarted::rememberedSelection)
        check(remapped != candidate && hint.candidateId == remapped && hint.ownerEpoch != ready.ownerEpoch)
        check(snapshot(restarted).let { it.channel.phase == Phase.IDLE && it.profile == null })
        bt.bonded = false
        restarted.systemChanged(unbondedKey = key)
        check(ok(waitFor(restarted::list)).candidates.isEmpty())
        check(waitFor(restarted::rememberedSelection).candidateId == null)
        check(bt.sockets.isEmpty())
    }

    private fun switchClosesBeforeOpening() {
        val bt = Peer().apply { second = true; named = true }
        val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), profile)
        val candidates = ok(waitFor(owner::list)).candidates
        val old = start<ResultDto<Snapshot>> { owner.connect(candidates[0].id, it) }
        val first = bt.nextSocket()
        first.nextWrite()
        check(snapshot(owner).channel.deviceName == "Daily earbuds")
        val next = start<ResultDto<Snapshot>> { owner.connect(candidates[1].id, it) }
        failure("cancelled", old.await())
        val second = bt.nextSocket()
        check(first.closed.count == 0L)
        second.nextWrite()
        second.reads.add(response())
        val replacement = ok(next.await()).channel
        check(replacement.candidateId == candidates[1].id && replacement.deviceName == "Travel earbuds")
        check(ok(waitFor(owner::list)).candidates[1].label == replacement.deviceName)
        owner.systemChanged(adapterTurningOff = true)
        val after = snapshot(owner)
        second.closed.waitDone()
        check(after.channel.phase == Phase.IDLE && after.profile == null && after.channel.deviceName == null)
    }

    private fun openTimeoutClosesAndUnblocks() {
        val bt = Peer().apply { blockOpen = true }
        val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), profile, Deadlines(openMs = 400))
        val id = candidate(owner)
        val connect = start<ResultDto<Snapshot>> { owner.connect(id, it) }
        val socket = bt.nextSocket()
        socket.opened.waitDone()
        failure("timeout", connect.await())
        socket.closed.waitDone()
        socket.connectExited.waitDone()
        check(snapshot(owner).channel.phase == Phase.IDLE && socket.writes.isEmpty())
    }

    private fun refreshTimeoutClearsAndDisconnectPreempts() {
        val bt = Peer()
        val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), profile, Deadlines(refreshMs = 800))
        val id = candidate(owner)
        val connecting = start<ResultDto<Snapshot>> { owner.connect(id, it) }
        val first = bt.nextSocket()
        first.nextWrite()
        val disconnected = ok(waitFor(owner::disconnect))
        first.closed.waitDone()
        failure("cancelled", connecting.await())
        check(disconnected.channel.phase == Phase.IDLE && disconnected.profile == null)

        val reconnecting = start<ResultDto<Snapshot>> { owner.connect(id, it) }
        val second = bt.nextSocket()
        second.nextWrite()
        second.reads.add(response())
        ok(reconnecting.await())
        val stale = start(owner::refresh)
        second.nextWrite()
        failure("timeout", stale.await())
        second.closed.waitDone()
        second.reads.add(response())
        val after = snapshot(owner)
        check(after.channel.phase == Phase.IDLE && after.channel.error?.code == "timeout")
        check(after.profile == null && after.battery == null && after.multipoint.enabled == null)
    }

    private fun broadcastCancelsStaleList() {
        val bt = Peer()
        val owner = LibertyControlOwner(BondedDevices(bt), MemoryStore(), null)
        snapshot(owner)
        val hold = CountDownLatch(1)
        bt.blockList = hold
        val list = start(owner::list)
        bt.listEntered.await(5, TimeUnit.SECONDS).also { check(it) }
        owner.systemChanged()
        // The owner handles the broadcast while the enumeration worker is still blocked.
        waitFor(owner::rememberedSelection)
        hold.countDown()
        failure("cancelled", list.await())
    }

    private fun snapshot(owner: LibertyControlOwner) = waitFor<Snapshot>(owner::snapshot)
    private fun candidate(owner: LibertyControlOwner): CandidateId = ok(waitFor(owner::list)).candidates.first().id
    private fun <T> ok(value: ResultDto<T>): T = (value as ResultDto.Ok).value
    private fun failure(code: String, result: ResultDto<*>) =
        check((result as? ResultDto.Failed)?.error?.code == code) { "expected $code, got $result" }
    private fun <T> start(command: ((T) -> Unit) -> Unit) =
        CompletableFuture<T>().also { future -> command { future.complete(it) } }
    private fun <T> waitFor(command: ((T) -> Unit) -> Unit): T = start(command).await()
    private fun <T> CompletableFuture<T>.await(): T = get(5, TimeUnit.SECONDS)
    private fun CountDownLatch.waitDone() { check(await(5, TimeUnit.SECONDS)) }

    private class MemoryStore : SelectionStore {
        @Volatile var value: String? = null
        val saved = CountDownLatch(1)
        @Volatile private var phoneTag: String? = null
        @Volatile var rejectPhoneTagWrites = false
        override fun loadPhoneTag(nativeKey: String) = phoneTag
        override fun savePhoneTag(nativeKey: String, tag: String): Boolean {
            if (rejectPhoneTagWrites) return false
            phoneTag = tag
            return true
        }
        override fun load() = value
        override fun save(nativeKey: String) { value = nativeKey; saved.countDown() }
    }

    private class Peer : ClassicBluetooth {
        @Volatile var granted = true
        @Volatile var enabled = true
        @Volatile var bonded = true
        @Volatile var second = false
        var named = false
        var expectedUuid = profile.serviceUuid
        var transportOnly = false
        @Volatile var blockOpen = false
        @Volatile var blockList: CountDownLatch? = null
        val listEntered = CountDownLatch(1)
        val sockets = LinkedBlockingQueue<Socket>()
        private val socketCount = AtomicInteger()
        override fun checkWorkerThread() = Unit
        override fun hasConnectPermission() = granted
        override fun adapterAccess() = if (enabled) AdapterAccess.ON else AdapterAccess.OFF
        override fun bondedDevices(): List<BondedDevice> {
            check(granted)
            blockList?.let { listEntered.countDown(); it.waitDone() }
            return buildList {
                if (bonded) add(device(key))
                if (second) add(device("headphones-two"))
            }
        }
        private fun device(key: String) = object : BondedDevice {
            override val nativeKey = key
            override val label = if (!named) key else if (key == Int01Tests.key) "  Daily earbuds  " else " Travel earbuds "
            override fun createSecureRfcommSocket(serviceUuid: UUID): RfcommSocket {
                check(serviceUuid == expectedUuid)
                check(socketCount.incrementAndGet() == 1)
                return Socket(blockOpen, transportOnly) { socketCount.decrementAndGet() }.also { sockets.add(it) }
            }
        }
        fun nextSocket(): Socket = checkNotNull(sockets.poll(5, TimeUnit.SECONDS))
    }

    private class Socket(private val blockOpen: Boolean, private val transportOnly: Boolean, private val onClose: () -> Unit) : RfcommSocket {
        val opened = CountDownLatch(1)
        val connectExited = CountDownLatch(1)
        val closed = CountDownLatch(1)
        val reads = LinkedBlockingQueue<ByteArray>()
        val writes = LinkedBlockingQueue<Int>()
        @Volatile var lastWrite: ByteArray? = null
        val readEntered = CountDownLatch(1)
        override fun connect() {
            opened.countDown()
            try { if (blockOpen) { closed.waitDone(); throw IOException() } }
            finally { connectExited.countDown() }
        }
        override fun close() {
            onClose()
            closed.countDown()
            reads.add(ByteArray(0))
        }
        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            check(!transportOnly) { "Probe invoked read" }
            readEntered.countDown()
            val part = checkNotNull(reads.poll(5, TimeUnit.SECONDS))
            if (part.isEmpty()) throw IOException()
            part.copyInto(buffer, offset)
            return part.size
        }
        override fun write(buffer: ByteArray, offset: Int, length: Int) {
            check(!transportOnly) { "Probe invoked write" }
            lastWrite = buffer.copyOfRange(offset, offset + length)
            writes.add(length)
        }
        fun nextWrite() { check(writes.poll(5, TimeUnit.SECONDS) == 10) }
    }

    private fun modeUpdate(ambient: Int, strengths: Int = 0x10, size: Int = 7): ByteArray {
        val body = ByteArray(size).apply {
            this[0] = ambient.toByte()
            this[1] = strengths.toByte()
        }
        val data = byteArrayOf(9, -1, 0, 0, 1, 6, 1, (size + 10).toByte(), 0) + body
        return data + data.sumOf { it.toInt() }.toByte()
    }

    private fun response(
        left: Int = 3, ambient: Int = 0, multipoint: Int = 0, strengths: Int = 0x10, wind: Int = 0,
    ): ByteArray {
        val body = ByteArray(154).apply {
            this[2] = left.toByte()
            this[119] = ambient.toByte()
            this[120] = strengths.toByte()
            this[123] = wind.toByte()
            this[130] = multipoint.toByte()
            "64.9701.28".encodeToByteArray().copyInto(this, 6)
            "3957001122334455".encodeToByteArray().copyInto(this, 16)
        }
        val data = byteArrayOf(9, -1, 0, 0, 1, 1, 1, 164.toByte(), 0) + body
        return data + data.sumOf { it.toInt() }.toByte()
    }
}
