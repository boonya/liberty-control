package dev.boonya.libertycontrol.integration

import dev.boonya.libertycontrol.bluetooth.AdapterAccess
import dev.boonya.libertycontrol.bluetooth.BluetoothAccess
import dev.boonya.libertycontrol.bluetooth.BondedCandidate
import dev.boonya.libertycontrol.bluetooth.BondedDevice
import dev.boonya.libertycontrol.bluetooth.BondedDevices
import dev.boonya.libertycontrol.bluetooth.CandidateId
import dev.boonya.libertycontrol.protocol.A3957Status
import dev.boonya.libertycontrol.protocol.A3957Ambient
import dev.boonya.libertycontrol.protocol.A3957ModeTransitionPlan
import dev.boonya.libertycontrol.protocol.planOfflineA3957ModeTransition
import dev.boonya.libertycontrol.protocol.encodeOfflineA3957ModeFrame
import dev.boonya.libertycontrol.protocol.compareA3957Modes
import dev.boonya.libertycontrol.protocol.A3957StatusReader
import dev.boonya.libertycontrol.protocol.A3957Observation
import dev.boonya.libertycontrol.protocol.observeA3957State
import dev.boonya.libertycontrol.protocol.A3957Host
import dev.boonya.libertycontrol.protocol.hostConnectionRequest
import dev.boonya.libertycontrol.protocol.hostsRequest
import dev.boonya.libertycontrol.protocol.stateRequest
import dev.boonya.libertycontrol.protocol.streamA3957State
import dev.boonya.libertycontrol.protocol.ProtocolFailure
import dev.boonya.libertycontrol.protocol.VerifiedA3957Profile
import dev.boonya.libertycontrol.transport.RfcommChannel
import dev.boonya.libertycontrol.transport.RfcommTransport
import dev.boonya.libertycontrol.transport.TransportError
import dev.boonya.libertycontrol.transport.TransportFailure
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

internal interface SelectionStore {
    fun load(): String?
    fun save(nativeKey: String)
    fun loadHistory(): List<String> = listOfNotNull(load())
    fun loadPhoneTag(nativeKey: String): String? = null
    fun savePhoneTag(nativeKey: String, tag: String): Boolean = false
}

internal data class Deadlines(val openMs: Long = 10_000, val validationMs: Long = 5_000, val refreshMs: Long = 5_000)

/** Process owner. Only reducer tasks touch snapshots, listeners, and operation identity. */
internal class LibertyControlOwner(
    private val devices: BondedDevices,
    private val selection: SelectionStore,
    private val verifiedProfile: VerifiedA3957Profile?,
    private val deadlines: Deadlines = Deadlines(),
    private val utcMillis: () -> Long = System::currentTimeMillis,
) {
    private val reducer = ScheduledThreadPoolExecutor(1) { daemon(it, "LibertyControl owner") }
        .apply { removeOnCancelPolicy = true }
    private val access = Executors.newSingleThreadExecutor { daemon(it, "LibertyControl access") }
    private val io = Executors.newCachedThreadPool { daemon(it, "LibertyControl RFCOMM") }
    private val close = Executors.newSingleThreadExecutor { daemon(it, "LibertyControl close") }
    private val transport = RfcommTransport(devices, verifiedProfile?.serviceUuid)
    private val diagnosticTransport = RfcommTransport(devices, DIAGNOSTIC_UUID)
    private var diagnostic: Diagnostic? = null
    private var state = Snapshot(UUID.randomUUID().toString())
    private var accessVersion = 0L
    private var denialHint = Permission.UNKNOWN
    private var remembered: CandidateId? = null
    private var session: Session? = null
    private var pending: Work? = null
    private var closing = 0
    private val observers = mutableSetOf<(Snapshot) -> Unit>()

    private class Session(
        val generation: Long,
        val id: CandidateId,
        val nativeKey: String,
        val channel: RfcommChannel,
        val reader: A3957StatusReader,
        val readOnly: Boolean,
    ) {
        // Only the latest validated mode block and, after opt-in, one older block.
        var latestMode: ByteArray? = null
        var latestModeNanos = 0L
        var modeIoBusy = false
        val hostIds = mutableMapOf<List<Byte>, HostId>()
        var hostRevision = 0L
        var hostStartedAtNanos = 0L
        var fullHostsSafe = false
        var listedHosts = emptyMap<HostId, A3957Host>()
        var phoneTag: String? = null
        var waitingForMode: Ambient? = null
        var beforeModeWrite: ByteArray? = null
        var baselineMode: ByteArray? = null
        var modeClient: Any? = null
    }
    private class Work(
        val epoch: String, val generation: Long, val operation: Operation,
        val reply: (ResultDto<Snapshot>) -> Unit,
    ) {
        var timer: ScheduledFuture<*>? = null
        var deadlineNanos: Long = 0
    }

    private class Diagnostic(
        val client: Any,
        val requestId: String,
        val channel: RfcommChannel,
        val operation: Operation,
        val reply: (ResultDto<Unit>) -> Unit,
        timeoutMs: Long,
    ) {
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        var timer: ScheduledFuture<*>? = null
        var replied = false
        var workerDone = false
        var aborting = false
        @Volatile var abortRequested = false
    }

    private data class Probe(
        val bluetooth: BluetoothAccess,
        val candidates: List<BondedCandidate> = emptyList(),
        val preferred: CandidateId? = null,
        val history: List<CandidateId> = emptyList(),
        val failure: String? = null,
    )

    fun observe(listener: (Snapshot) -> Unit): () -> Unit {
        reducer.execute {
            observers.add(listener)
            deliver(listener, state)
        }
        return { reducer.execute { observers.remove(listener) } }
    }

    fun widgetSnapshot(reply: (Snapshot) -> Unit) = reducer.execute { reply(state) }

    fun snapshot(reply: (Snapshot) -> Unit) = reducer.execute {
        monitor { reply(state) }
    }

    /** Permission hints are accepted only from a completed explicit platform request. */
    fun permissionRequested(hint: Permission, done: () -> Unit) = reducer.execute {
        diagnostic?.let { abortDiagnostic(it, "cancelled") }
        denialHint = if (hint == Permission.DENIED || hint == Permission.BLOCKED) hint else Permission.UNKNOWN
        accessVersion++
        monitor(done = done)
    }

    fun systemChanged(
        adapterTurningOff: Boolean = false, lostKey: String? = null, unbondedKey: String? = null,
    ) = reducer.execute {
        accessVersion++
        if (adapterTurningOff || unbondedKey != null) {
            diagnostic?.let { abortDiagnostic(it, if (adapterTurningOff) "adapterOff" else "cancelled") }
        }
        if (unbondedKey != null) access.execute { devices.forget(unbondedKey) }
        if (adapterTurningOff && state.bluetooth.adapter == AdapterAccess.ON) {
            invalidate(BridgeError("adapterOff", Operation.MONITOR),
                state.bluetooth.copy(adapter = AdapterAccess.OFF))
        } else if (unbondedKey != null && unbondedKey == session?.nativeKey) {
            invalidate(BridgeError("candidateNotFound", Operation.MONITOR))
        } else if (lostKey != null && lostKey == session?.nativeKey) {
            invalidate(BridgeError("transportLost", Operation.MONITOR))
        }
        monitor(announce = true)
    }

    fun list(reply: (ResultDto<BondedList>) -> Unit) = reducer.execute {
        val epoch = state.ownerEpoch
        val generation = state.generation
        val version = accessVersion
        probeAsync { probe ->
            if (version != accessVersion || generation != state.generation) {
                reply(failed("cancelled", Operation.LIST))
            } else {
                applyProbe(probe, false)
                val code = accessError() ?: probe.failure
                if (code != null) reply(failed(code, Operation.LIST))
                else if (generation != state.generation) reply(failed("cancelled", Operation.LIST))
                else reply(ResultDto.Ok(BondedList(epoch, generation, probe.candidates, probe.history)))
            }
        }
    }

    /** Use the picker directory without changing the owner snapshot or remembered device. */
    fun resolveSdpCandidate(id: CandidateId, reply: (ResultDto<BondedDevice>) -> Unit) =
        reducer.execute {
            val version = accessVersion
            worker(access, { devices.resolve(id) }) { result ->
                reply(if (version != accessVersion) failed("cancelled", Operation.SDP) else result.fold(
                    onSuccess = { ResultDto.Ok(it) },
                    onFailure = { failed(failureCode(it), Operation.SDP) },
                ))
            }
        }

    fun rememberedSelection(reply: (RememberedSelection) -> Unit) = reducer.execute {
        reply(RememberedSelection(state.ownerEpoch, state.generation, remembered))
    }

    /**
     * Explicit experiments only: one secure socket and no control session.
     * Keep the slot occupied until both worker and cancellation cleanup have exited.
     */
    fun probeRfcomm(client: Any, requestId: String, id: CandidateId, reply: (ResultDto<Unit>) -> Unit) =
        runDiagnostic(client, requestId, id, Operation.RFCOMM_PROBE, reply)

    fun probeA3957State(client: Any, requestId: String, id: CandidateId, reply: (ResultDto<Unit>) -> Unit) =
        runDiagnostic(client, requestId, id, Operation.A3957_STATE_PROBE, reply)

    fun probeA3957Passive(client: Any, requestId: String, id: CandidateId, reply: (ResultDto<Unit>) -> Unit) =
        runDiagnostic(client, requestId, id, Operation.A3957_PASSIVE_PROBE, reply)

    private fun runDiagnostic(
        client: Any, requestId: String, id: CandidateId, op: Operation, reply: (ResultDto<Unit>) -> Unit,
    ) = reducer.execute {
        accessError()?.let { reply(failed(it, op)); return@execute }
        if (diagnostic != null || state.channel.phase != Phase.IDLE || pending != null || closing > 0) {
            reply(failed("busy", op))
            return@execute
        }
        val channel = diagnosticTransport.reserve(id)
        val work = Diagnostic(client, requestId, channel, op, reply, deadlines.openMs)
        diagnostic = work
        work.timer = reducer.schedule({ abortDiagnostic(work, "timeout") }, deadlines.openMs, TimeUnit.MILLISECONDS)
        worker(io, {
            try {
                fun checkActive() {
                    if (work.abortRequested || System.nanoTime() - work.deadline >= 0) {
                        throw TransportFailure(TransportError.CANCELLED)
                    }
                }
                checkActive()
                channel.open()
                when (op) {
                    Operation.A3957_STATE_PROBE -> observeA3957State(channel, sendRequest = true, checkActive = ::checkActive)
                    Operation.A3957_PASSIVE_PROBE -> observeA3957State(channel, sendRequest = false, checkActive = ::checkActive)
                    else -> Unit
                }
            } finally {
                channel.close()
            }
        }) { result ->
            work.workerDone = true
            if (!work.replied) {
                val error = if (System.nanoTime() - work.deadline >= 0) "timeout"
                    else result.exceptionOrNull()?.let(::failureCode)
                replyDiagnostic(work, if (error == null) ResultDto.Ok(Unit) else failed(error, op))
            }
            retireDiagnostic(work)
        }
    }

    fun cancelRfcommProbe(client: Any, requestId: String? = null) = reducer.execute {
        diagnostic?.takeIf { it.client === client && (requestId == null || it.requestId == requestId) }
            ?.let { abortDiagnostic(it, "cancelled") }
    }

    private fun abortDiagnostic(work: Diagnostic, code: String) {
        if (diagnostic !== work || work.replied) return
        work.abortRequested = true
        work.aborting = true
        worker(close, { work.channel.close() }) {
            work.aborting = false
            retireDiagnostic(work)
        }
        replyDiagnostic(work, failed(code, work.operation))
    }

    private fun replyDiagnostic(work: Diagnostic, result: ResultDto<Unit>) {
        work.replied = true
        work.timer?.cancel(false)
        deliver(work.reply, result)
    }

    private fun retireDiagnostic(work: Diagnostic) {
        if (diagnostic === work && work.workerDone && !work.aborting) diagnostic = null
    }

    fun connect(id: CandidateId, reply: (ResultDto<Snapshot>) -> Unit) =
        startConnection(id, Operation.CONNECT, reply)

    fun connectReadOnly(id: CandidateId, reply: (ResultDto<Snapshot>) -> Unit) =
        startConnection(id, Operation.CONNECT_READ_ONLY, reply)

    private fun startConnection(id: CandidateId, op: Operation, reply: (ResultDto<Snapshot>) -> Unit) = reducer.execute {
        val readOnly = op == Operation.CONNECT_READ_ONLY
        accessError()?.let { reply(failed(it, op)); return@execute }
        if ((readOnly && state.channel.phase != Phase.IDLE) ||
            session?.readOnly == true || pending?.operation == Operation.CONNECT_READ_ONLY
        ) {
            reply(failed("busy", op))
            return@execute
        }
        if (state.channel.candidateId == id) {
            if (state.channel.phase == Phase.READY) {
                val generation = state.generation
                monitor {
                    if (state.generation == generation && state.channel.phase == Phase.READY &&
                        state.channel.candidateId == id
                    ) reply(ResultDto.Ok(state))
                    else reply(failed(accessError() ?: "cancelled", op))
                }
                return@execute
            }
            if (pending?.operation == op) {
                reply(failed("busy", op))
                return@execute
            }
        }
        if (closing > 0 || diagnostic != null) {
            reply(failed("busy", op))
            return@execute
        }

        val previous = session
        session = null
        cancelPending()
        publish(cleared(ChannelDto(Phase.CONNECTING, id), bump = true))
        val work = begin(op, reply, deadlines.openMs)
        fun resolveCandidate() {
            if (!current(work)) return
            worker(access, { devices.resolve(id).let { it.nativeKey to BondedDevices.displayName(it) } }) { result ->
                if (!currentBeforeDeadline(work)) return@worker
                result.fold({ (key, name) -> open(work, id, key, name) }, { reject(work, failureCode(it)) })
            }
        }
        if (previous != null) {
            retire(previous) { error ->
                if (error == null) resolveCandidate()
                else if (currentBeforeDeadline(work)) reject(work, error)
            }
        } else resolveCandidate()
    }

    fun disconnect(reply: (ResultDto<Snapshot>) -> Unit) = reducer.execute {
        if (state.channel.phase == Phase.IDLE || state.channel.phase == Phase.DISCONNECTING) {
            reply(ResultDto.Ok(state))
            return@execute
        }
        val previous = session
        session = null
        cancelPending()
        if (previous == null) {
            publish(cleared(ChannelDto(), bump = true))
            reply(ResultDto.Ok(state))
        } else {
            publish(cleared(ChannelDto(Phase.DISCONNECTING), bump = true))
            val work = begin(Operation.DISCONNECT, reply, deadlines.openMs)
            retire(previous) { error ->
                if (currentBeforeDeadline(work)) {
                    if (error != null) reject(work, error)
                    else {
                        publish(cleared(ChannelDto()))
                        finish(work, ResultDto.Ok(state))
                    }
                }
            }
        }
    }

    fun refresh(reply: (ResultDto<Snapshot>) -> Unit) = reducer.execute {
        val op = Operation.REFRESH
        val active = session
        if (active == null || state.channel.phase != Phase.READY) reply(failed("notReady", op))
        else if (pending != null) reply(failed("busy", op))
        else read(begin(op, reply, deadlines.refreshMs), active)
    }

    fun modeDiagnostic(
        client: Any,
        action: ModeAction,
        epoch: String,
        generation: Double,
        reply: (Boolean) -> Unit,
    ) = reducer.execute {
        val active = session
        val latest = active?.latestMode
        if (epoch != state.ownerEpoch || generation != state.generation.toDouble() ||
            active == null || latest == null || accessError() != null ||
            state.channel.phase != Phase.READ_ONLY_OBSERVED ||
            (active.modeClient != null && active.modeClient !== client)
        ) {
            reply(false)
            return@execute
        }

        val next = when (action) {
            ModeAction.CAPTURE -> {
                active.modeClient = client
                active.baselineMode = latest
                ModeDiagnostic.BaselineSaved
            }
            ModeAction.COMPARE -> {
                val baseline = active.baselineMode
                if (baseline == null) {
                    reply(false)
                    return@execute
                }
                // A new decoded frame owns a new array, even if its contents or timestamp
                // match. Other snapshot revisions cannot be mistaken for a reception.
                if (baseline === latest) ModeDiagnostic.NoNewerFrame
                else {
                    active.baselineMode = latest
                    ModeDiagnostic.Summary(compareA3957Modes(baseline, latest))
                }
            }
            ModeAction.CLEAR -> {
                active.modeClient = null
                active.baselineMode = null
                null
            }
        }
        publish(state.copy(modeDiagnostic = next))
        reply(true)
    }

    /** One explicit send at a time; a new observation can re-enable controls, not acknowledge a write. */
    fun tryAmbient(target: Ambient, epoch: String, generation: Double, reply: (String) -> Unit) =
        reducer.execute {
            val active = session
            val sample = active?.latestMode
            if (active == null || !active.readOnly || sample == null ||
                epoch != state.ownerEpoch || generation != active.generation.toDouble() ||
                pending != null || state.channel.phase != Phase.READ_ONLY_OBSERVED || accessError() != null
            ) { reply("blocked"); return@execute }
            if (active.modeIoBusy || active.waitingForMode != null) { reply("used"); return@execute }
            fun fresh() = System.nanoTime() - active.latestModeNanos <= TimeUnit.SECONDS.toNanos(30)
            if (!fresh()) { reply("stale"); return@execute }
            val plan = planOfflineA3957ModeTransition(sample, A3957Ambient.valueOf(target.name))
            if (plan == A3957ModeTransitionPlan.NoOp) { reply("unchanged"); return@execute }
            if (plan !is A3957ModeTransitionPlan.OfflineCandidate) { reply("unsupported"); return@execute }
            val packet = encodeOfflineA3957ModeFrame(plan)
            active.modeIoBusy = true
            active.waitingForMode = target
            active.beforeModeWrite = sample
            publish(state)
            var finished = false
            val timer = reducer.schedule({
                if (!finished) {
                    finished = true
                    if (session === active) invalidate(BridgeError("timeout", Operation.MONITOR))
                    reply("unknown")
                }
            }, 3, TimeUnit.SECONDS)
            worker(io, {
                devices.resolve(active.id)
                val permitted = reducer.submit<Boolean> {
                    !finished && session === active && pending == null &&
                        active.latestMode === sample && fresh() && accessError() == null
                }.get()
                if (permitted) {
                    active.channel.write(packet)
                    // Give firmware time to apply the mode before the one readback request.
                    // This is on the I/O worker; the existing stream still owns all reads.
                    TimeUnit.MILLISECONDS.sleep(400)
                    // Recheck the session after the delay; a later observation is not an ACK.
                    val canRequest = reducer.submit<Boolean> {
                        !finished && session === active && pending == null && accessError() == null
                    }.get()
                    if (canRequest) active.channel.write(stateRequest())
                }
                permitted
            }) { result ->
                if (!finished) {
                    finished = true
                    timer.cancel(false)
                    val outcome = if (session !== active) "unknown" else result.fold(
                        { if (it) "sent" else "blocked" },
                        {
                            invalidate(BridgeError(failureCode(it), Operation.MONITOR))
                            "unknown"
                        },
                    )
                    if (session === active) {
                        active.modeIoBusy = false
                        if (outcome == "blocked") active.waitingForMode = null
                        releaseModeGate(active)
                        publish(state)
                    }
                    reply(outcome)
                }
            }
        }

    private fun releaseModeGate(active: Session, observed: Ambient? = state.ambient?.value) {
        if (!active.modeIoBusy && active.waitingForMode != null &&
            active.latestMode !== active.beforeModeWrite && observed == active.waitingForMode
        ) {
            active.waitingForMode = null
            active.beforeModeWrite = null
        }
    }

    /** Request one observation on the live experimental channel without sending a mode command. */
    fun refreshAmbient(epoch: String, generation: Double, reply: (Boolean) -> Unit) =
        requestLiveObservation(epoch, generation, false, reply)

    fun refreshHosts(epoch: String, generation: Double, reply: (Boolean) -> Unit) =
        requestLiveObservation(epoch, generation, true, reply)

    fun markThisPhone(epoch: String, generation: Double, id: HostId, reply: (Boolean) -> Unit) =
        reducer.execute {
            val active = session
            if (active == null || !active.readOnly || active.modeIoBusy || active.waitingForMode != null ||
                epoch != state.ownerEpoch || generation != active.generation.toDouble() ||
                pending != null || state.channel.phase != Phase.READ_ONLY_OBSERVED || accessError() != null
            ) { reply(false); return@execute }
            val peer = active.listedHosts[id]
            if (peer == null || !active.fullHostsSafe || !peer.connected || isThisPhone(active, peer) || peer.address.size != 6 ||
                peer.address.all { it.toInt() == 0 }
            ) { reply(false); return@execute }
            val tag = phoneTag(active.nativeKey, peer.address)
            if (!runCatching { selection.savePhoneTag(active.nativeKey, tag) }.getOrDefault(false)) {
                reply(false)
                return@execute
            }
            active.phoneTag = tag
            publish(state.copy(multipoint = state.multipoint.copy(
                hosts = state.multipoint.hosts?.let { it.copy(value = hostRows(active)) },
            )))
            reply(true)
        }

    private fun phoneTag(key: String, address: List<Byte>): String =
        java.security.MessageDigest.getInstance("SHA-256")
            .digest(key.encodeToByteArray() + byteArrayOf(0) + address.toByteArray())
            .joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }

    private fun isThisPhone(active: Session, device: A3957Host): Boolean =
        active.phoneTag == phoneTag(active.nativeKey, device.address)

    private fun hostRows(active: Session): List<HostDto> =
        active.listedHosts.map { (id, device) ->
            HostDto(id, device.name, device.connected, isThisPhone(active, device))
        }

    /** Never retry a write or evict an unconfirmed peer. */
    fun setHostConnection(
        epoch: String, generation: Double, id: HostId, connect: Boolean,
        expectedSecondary: HostId?, reply: (Boolean) -> Unit,
    ) = reducer.execute {
        val active = session
        if (active == null || !active.readOnly || active.modeIoBusy || active.waitingForMode != null ||
            epoch != state.ownerEpoch || generation != active.generation.toDouble() ||
            pending != null || state.channel.phase != Phase.READ_ONLY_OBSERVED || accessError() != null
        ) { reply(false); return@execute }

        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        fun live() = session === active && pending == null && accessError() == null &&
            System.nanoTime() < deadline
        fun safeHosts(): Map<HostId, A3957Host>? = active.listedHosts.takeIf { hosts ->
            live() && active.fullHostsSafe && state.multipoint.enabled?.value == true &&
                hosts.values.count { it.connected } in 1..2
        }
        active.modeIoBusy = true
        publish(state)
        var finished = false
        val timer = reducer.schedule({
            if (!finished) {
                finished = true
                if (session === active) invalidate(BridgeError("timeout", Operation.MONITOR))
                reply(false)
            }
        }, 10, TimeUnit.SECONDS)
        worker(io, transaction@{
            // The protocol has no request ID. Use only a newly assembled full list after
            // each request, never cached UI state or a partial multipart list.
            fun observeHosts(): Long? {
                devices.resolve(active.id)
                val requestedAt = reducer.submit<Long?> { if (live()) System.nanoTime() else null }.get()
                    ?: return null
                active.channel.write(hostsRequest())
                val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
                while (System.nanoTime() < until) {
                    val revision = reducer.submit<Long> {
                        if (!live()) -1L
                        else if (active.hostRevision > 0 && active.hostStartedAtNanos - requestedAt >= 0) active.hostRevision
                        else 0L
                    }.get()
                    if (revision < 0) return null
                    if (revision > 0) return revision
                    TimeUnit.MILLISECONDS.sleep(30)
                }
                return null
            }
            fun write(revision: Long, peerId: HostId, turnOn: Boolean, check: (Map<HostId, A3957Host>) -> Boolean): Boolean {
                devices.resolve(active.id)
                val peer = reducer.submit<A3957Host?> {
                    val hosts = safeHosts()
                    if (active.hostRevision != revision || hosts == null || !check(hosts)) null
                    else hosts[peerId]?.takeIf { !isThisPhone(active, it) && it.connected != turnOn }
                }.get() ?: return false
                active.channel.write(hostConnectionRequest(peer.address, turnOn))
                TimeUnit.MILLISECONDS.sleep(500)
                return true
            }
            val initial = observeHosts() ?: return@transaction false
            fun eligible(hosts: Map<HostId, A3957Host>): Boolean {
                val target = hosts[id] ?: return false
                if (isThisPhone(active, target) || target.connected == connect) return false
                val online = hosts.entries.filter { it.value.connected }
                if (!connect) return expectedSecondary == null && online.size == 2
                if (online.size == 1) return expectedSecondary == null
                // When both slots are occupied, only auto-swap if the protected phone stays online.
                return online.size == 2 && expectedSecondary != null &&
                    online.any { isThisPhone(active, it.value) } &&
                    online.singleOrNull { !isThisPhone(active, it.value) }?.key == expectedSecondary
            }
            val beforeAction = if (connect && expectedSecondary != null) {
                if (!write(initial, expectedSecondary, false, ::eligible)) return@transaction false
                observeHosts() ?: return@transaction false
            } else initial
            val sent = if (connect) {
                write(beforeAction, id, true) { hosts ->
                    val confirmedVacancy = expectedSecondary == null ||
                        (hosts[expectedSecondary]?.connected == false &&
                            hosts.values.any { it.connected && isThisPhone(active, it) })
                    hosts.values.count { it.connected } == 1 && confirmedVacancy
                }
            } else write(beforeAction, id, false, ::eligible)
            if (!sent) return@transaction false
            val confirmed = observeHosts() ?: return@transaction false
            reducer.submit<Boolean> {
                val hosts = safeHosts()
                active.hostRevision == confirmed && hosts != null && hosts[id]?.connected == connect &&
                    (expectedSecondary == null || hosts[expectedSecondary]?.connected == false)
            }.get()
        }) { result ->
            if (!finished) {
                finished = true
                timer.cancel(false)
                if (session === active) {
                    if (result.isFailure) invalidate(BridgeError(failureCode(result.exceptionOrNull()!!), Operation.MONITOR))
                    else {
                        active.modeIoBusy = false
                        publish(state)
                    }
                }
                reply(session === active && result.getOrDefault(false))
            }
        }
    }

    private fun requestLiveObservation(epoch: String, generation: Double, hosts: Boolean, reply: (Boolean) -> Unit) =
        reducer.execute {
            val active = session
            if (active == null || !active.readOnly || active.modeIoBusy ||
                epoch != state.ownerEpoch || generation != active.generation.toDouble() ||
                pending != null || state.channel.phase != Phase.READ_ONLY_OBSERVED || accessError() != null
            ) { reply(false); return@execute }
            active.modeIoBusy = true
            publish(state)
            var finished = false
            val timer = reducer.schedule({
                if (!finished) {
                    finished = true
                    if (session === active) invalidate(BridgeError("timeout", Operation.MONITOR))
                    reply(false)
                }
            }, 3, TimeUnit.SECONDS)
            worker(io, {
                devices.resolve(active.id)
                val permitted = reducer.submit<Boolean> {
                    !finished && session === active && pending == null && accessError() == null
                }.get()
                if (permitted) active.channel.write(if (hosts) hostsRequest() else stateRequest())
                permitted
            }) { result ->
                if (!finished) {
                    finished = true
                    timer.cancel(false)
                    val sent = session === active && result.getOrDefault(false)
                    if (session === active) {
                        if (result.isFailure) {
                            invalidate(BridgeError(failureCode(result.exceptionOrNull()!!), Operation.MONITOR))
                        } else {
                            active.modeIoBusy = false
                            releaseModeGate(active)
                            publish(state)
                        }
                    }
                    reply(sent)
                }
            }
        }

    fun clearModeDiagnostic(client: Any) = reducer.execute {
        val active = session
        if (active != null && active.modeClient === client) {
            active.modeClient = null
            active.baselineMode = null
            publish(state.copy(modeDiagnostic = null))
        }
    }

    private fun open(work: Work, id: CandidateId, key: String, name: String?) {
        try {
            val readOnly = work.operation == Operation.CONNECT_READ_ONLY
            // Only the explicit experiment may use the candidate endpoint; share
            // the diagnostic reservation, including during late factory cleanup.
            val channel = (if (readOnly) diagnosticTransport else transport).reserve(id)
            val active = Session(
                state.generation, id, key, channel, A3957StatusReader(channel, verifiedProfile), readOnly,
            )
            session = active
            worker(io, { channel.open() }) { result ->
                if (!currentBeforeDeadline(work, active)) return@worker
                result.fold({
                    publish(state.copy(channel = ChannelDto(Phase.VALIDATING, id, deviceName = name)))
                    if (readOnly) observeLive(work, active)
                    else {
                        arm(work, deadlines.validationMs)
                        read(work, active)
                    }
                }, { reject(work, failureCode(it)) })
            }
        } catch (e: Exception) {
            reject(work, failureCode(e))
        }
    }

    private fun observeLive(work: Work, active: Session) {
        fun isActive() = session === active && state.generation == active.generation
        worker(io, {
            streamA3957State(active.channel, sendRequest = true, includeModeUpdates = true, checkActive = {
                // In particular, do not start a write after retirement/deadline.
                val allowed = reducer.submit<Boolean> {
                    isActive() && (pending !== work || currentBeforeDeadline(work, active))
                }.get()
                if (!allowed) throw TransportFailure(TransportError.CANCELLED)
            }) { observation ->
                devices.resolve(active.id)
                // Apply backpressure: at most one pending frame on the reducer.
                reducer.submit<Boolean> {
                    if (!isActive()) return@submit false
                    val first = pending === work
                    if (first && !currentBeforeDeadline(work, active)) return@submit false
                    observation.modeBlock?.let {
                        active.latestMode = it
                        active.latestModeNanos = System.nanoTime()
                    }
                    val next = when (observation) {
                        is A3957Observation.Full -> observed(active.id, observation.status, readOnly = true)
                        is A3957Observation.Hosts -> {
                            val devices = observation.devices.distinctBy { it.address }
                            active.hostRevision++
                            active.hostStartedAtNanos = observation.startedAtNanos
                            active.fullHostsSafe = devices.size == observation.devices.size &&
                                devices.all { it.address.size == 6 && it.address.any { byte -> byte.toInt() != 0 } }
                            active.hostIds.keys.retainAll(devices.map { it.address }.toSet())
                            active.listedHosts = devices.associateBy { device ->
                                active.hostIds.getOrPut(device.address) { HostId(UUID.randomUUID().toString()) }
                            }
                            state.copy(multipoint = state.multipoint.copy(
                                hostsCapability = Capability.SUPPORTED,
                                hosts = Observed(hostRows(active), utcMillis()),
                            ))
                        }
                        is A3957Observation.Modes -> state.copy(
                            ambient = observation.ambient?.let { Observed(Ambient.valueOf(it.name), utcMillis()) },
                        )
                    }
                    releaseModeGate(active, next.ambient?.value)
                    if (first) {
                        active.phoneTag = runCatching { selection.loadPhoneTag(active.nativeKey) }.getOrNull()
                        remembered = active.id
                        access.execute { runCatching { selection.save(active.nativeKey) } }
                    }
                    publish(next)
                    if (first) finish(work, ResultDto.Ok(state))
                    true
                }.get()
            }
        }) { result ->
            if (!isActive()) return@worker
            val code = result.exceptionOrNull()?.let(::failureCode) ?: "transportLost"
            if (pending === work) {
                if (currentBeforeDeadline(work, active)) reject(work, code)
            } else {
                invalidate(BridgeError(code, Operation.MONITOR))
                monitor()
            }
        }
    }

    private fun read(work: Work, active: Session) {
        worker(io, {
            devices.resolve(active.id)
            val observations = active.reader.readStatus()
            devices.resolve(active.id)
            observations
        }) { result ->
            if (!currentBeforeDeadline(work, active)) return@worker
            result.fold({ observations ->
                // Recheck the latest system context before accepting even structurally valid data.
                monitor {
                    if (currentBeforeDeadline(work, active)) {
                        if (work.operation == Operation.CONNECT) {
                            remembered = active.id
                            access.execute { runCatching { selection.save(active.nativeKey) } }
                        }
                        publish(observed(active.id, observations))
                        finish(work, ResultDto.Ok(state))
                    }
                }
            }, { reject(work, failureCode(it)) })
        }
    }

    private fun observed(id: CandidateId, status: A3957Status, readOnly: Boolean = false): Snapshot {
        val now = utcMillis()
        return state.copy(
            channel = ChannelDto(
                if (readOnly) Phase.READ_ONLY_OBSERVED else Phase.READY, id,
                deviceName = state.channel.deviceName.takeIf { state.channel.candidateId == id },
            ),
            profile = if (readOnly) null else ProfileDto(now),
            battery = status.battery?.let {
                Observed(BatteryDto(
                    it.left?.let { step -> BatteryReadingDto.Steps(step.value, step.max) },
                    it.right?.let { step -> BatteryReadingDto.Steps(step.value, step.max) },
                    it.case?.let { step -> BatteryReadingDto.Steps(step.value, step.max) },
                ), now)
            },
            ambient = status.ambient?.let { Observed(Ambient.valueOf(it.name), now) },
            multipoint = MultipointDto(
                capability = if (status.multipointEnabled == null) Capability.UNKNOWN else Capability.SUPPORTED,
                enabled = status.multipointEnabled?.let { Observed(it, now) },
                hostsCapability = if (readOnly) state.multipoint.hostsCapability else Capability.UNKNOWN,
                hosts = if (readOnly) state.multipoint.hosts else null,
            ),
        )
    }

    private fun monitor(announce: Boolean = false, done: () -> Unit = {}) {
        val version = accessVersion
        probeAsync { probe ->
            if (version == accessVersion) {
                applyProbe(probe, announce)
                done()
            } else if (!announce) {
                monitor(done = done)
            }
        }
    }

    private fun probeAsync(done: (Probe) -> Unit) = worker(access, {
        val snapshot = devices.readAccess()
        if (!snapshot.connectGranted || snapshot.adapter != AdapterAccess.ON) Probe(snapshot)
        else {
            val lastKey = runCatching { selection.load() }.getOrNull()
            val keys = runCatching { selection.loadHistory() }.getOrDefault(emptyList())
            val (items, history, preferred) = devices.listWithHistory(keys, lastKey)
            Probe(snapshot, items, preferred, history)
        }
    }) { result ->
        done(result.getOrElse {
            val code = failureCode(it)
            val access = when (code) {
                "permissionDenied" -> BluetoothAccess(false, AdapterAccess.UNKNOWN)
                "adapterOff" -> BluetoothAccess(true, AdapterAccess.OFF)
                "adapterUnavailable" -> BluetoothAccess(true, AdapterAccess.UNAVAILABLE)
                else -> BluetoothAccess(true, AdapterAccess.UNKNOWN)
            }
            Probe(access, failure = code)
        })
    }

    private fun applyProbe(probe: Probe, announce: Boolean) {
        val access = probe.bluetooth
        if (access.connectGranted) denialHint = Permission.UNKNOWN
        else if (state.bluetooth.permission == Permission.GRANTED && denialHint == Permission.UNKNOWN) {
            denialHint = Permission.DENIED
        }
        val bluetooth = BluetoothDto(
            if (access.connectGranted) Permission.GRANTED else denialHint, access.adapter,
        )
        remembered = probe.preferred
        val active = state.channel.candidateId
        val code = accessError(bluetooth) ?: probe.failure ?: when {
            active != null && probe.candidates.none { it.id == active } -> "candidateNotFound"
            else -> null
        }
        val lostAccess = (state.bluetooth.permission == Permission.GRANTED && !access.connectGranted) ||
            (state.bluetooth.adapter == AdapterAccess.ON && access.adapter != AdapterAccess.ON)
        if (lostAccess && code != null) diagnostic?.let { abortDiagnostic(it, code) }
        if (code != null && (active != null || lostAccess)) {
            invalidate(BridgeError(code, Operation.MONITOR), bluetooth)
        } else if (announce || bluetooth != state.bluetooth) {
            publish(state.copy(bluetooth = bluetooth))
        }
    }

    private fun accessError(bluetooth: BluetoothDto = state.bluetooth): String? = when {
        bluetooth.permission == Permission.BLOCKED -> "permissionBlocked"
        bluetooth.permission != Permission.GRANTED -> "permissionDenied"
        else -> when (bluetooth.adapter) {
            AdapterAccess.ON -> null
            AdapterAccess.OFF -> "adapterOff"
            AdapterAccess.UNAVAILABLE -> "adapterUnavailable"
            AdapterAccess.UNKNOWN -> "internal"
        }
    }

    private fun begin(op: Operation, reply: (ResultDto<Snapshot>) -> Unit, ms: Long): Work =
        Work(state.ownerEpoch, state.generation, op, reply).also { pending = it; arm(it, ms) }

    private fun arm(work: Work, ms: Long) {
        work.timer?.cancel(false)
        work.deadlineNanos = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(ms)
        work.timer = reducer.schedule({ if (current(work)) reject(work, "timeout") }, ms, TimeUnit.MILLISECONDS)
    }

    private fun current(work: Work): Boolean =
        pending === work && state.ownerEpoch == work.epoch && state.generation == work.generation

    private fun currentBeforeDeadline(work: Work, active: Session? = null): Boolean {
        if (!current(work) || (active != null && (session !== active || active.generation != work.generation))) {
            return false // Retirement already resolved this worker and closed its own channel.
        }
        if (System.nanoTime() - work.deadlineNanos >= 0) {
            reject(work, "timeout")
            return false
        }
        return true
    }

    private fun reject(work: Work, code: String) {
        val previous = session
        session = null
        previous?.let { retire(it) }
        val effective = if (code == "permissionDenied" && denialHint == Permission.BLOCKED) "permissionBlocked" else code
        val bluetooth = when (effective) {
            "permissionDenied", "permissionBlocked" ->
                BluetoothDto(if (effective == "permissionBlocked") Permission.BLOCKED else Permission.DENIED)
            "adapterOff" -> state.bluetooth.copy(adapter = AdapterAccess.OFF)
            "adapterUnavailable" -> state.bluetooth.copy(adapter = AdapterAccess.UNAVAILABLE)
            else -> state.bluetooth
        }
        val error = BridgeError(effective, work.operation)
        val gatedBeforeSocket = work.operation == Operation.CONNECT &&
            code == "profileUnverified" && verifiedProfile == null
        publish(cleared(ChannelDto(error = error), bump = !gatedBeforeSocket)
            .copy(bluetooth = bluetooth))
        finish(work, ResultDto.Failed(error))
    }

    private fun invalidate(error: BridgeError, bluetooth: BluetoothDto = state.bluetooth) {
        val previous = session
        session = null
        previous?.let { retire(it) }
        publish(cleared(ChannelDto(error = error), bump = true).copy(bluetooth = bluetooth))
        cancelPending()
    }

    private fun retire(active: Session, done: (String?) -> Unit = {}) {
        active.latestMode = null
        active.baselineMode = null
        active.modeClient = null
        closing++
        worker(close, { active.channel.close() }) { result ->
            closing--
            done(result.exceptionOrNull()?.let(::failureCode))
        }
    }

    private fun cancelPending() {
        pending?.let { finish(it, failed("cancelled", it.operation)) }
    }

    private fun finish(work: Work, result: ResultDto<Snapshot>) {
        work.timer?.cancel(false)
        pending = null
        deliver(work.reply, result)
    }

    private fun cleared(channel: ChannelDto, bump: Boolean = false): Snapshot = state.copy(
        generation = state.generation + if (bump) 1 else 0,
        channel = channel, profile = null, battery = null, ambient = null, multipoint = MultipointDto(), modeDiagnostic = null,
    )

    private fun publish(next: Snapshot) {
        val active = session
        val experimental = next.channel.phase == Phase.READ_ONLY_OBSERVED && active?.generation == next.generation
        state = next.copy(
            revision = state.revision + 1,
            modeIoBusy = experimental && active?.modeIoBusy == true,
            awaitingMode = if (experimental) active?.waitingForMode else null,
        )
        observers.forEach { deliver(it, state) }
    }

    private fun <T> worker(executor: java.util.concurrent.Executor, task: () -> T, done: (Result<T>) -> Unit) {
        executor.execute {
            val result = runCatching(task)
            reducer.execute { done(result) }
        }
    }

    private companion object {
        val DIAGNOSTIC_UUID: UUID = UUID.fromString("0cf12d31-fac3-4553-bd80-d6832e7b3957")
        fun daemon(task: Runnable, name: String) = Thread(task, name).apply { isDaemon = true }
        fun failureCode(e: Throwable): String = when (e) {
            is TransportFailure -> e.code.wireCode
            is ProtocolFailure -> e.code.wireCode
            is SecurityException -> "permissionDenied"
            else -> TransportError.INTERNAL.wireCode
        }
        fun failed(code: String, operation: Operation) = ResultDto.Failed(BridgeError(code, operation))
        // A dead JS listener or Promise must not interrupt the reducer.
        fun <T> deliver(callback: (T) -> Unit, value: T) { runCatching { callback(value) } }
    }
}
