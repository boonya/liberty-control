package dev.boonya.libertycontrol.integration

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.ViewManager
import dev.boonya.libertycontrol.bluetooth.CandidateId
import dev.boonya.libertycontrol.protocol.A3957ModeComparison
import java.util.Locale

internal class LibertyControlPackage(private val owner: LibertyControlOwner) : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(LibertyControlModule(reactContext, owner))

    override fun createViewManagers(
        reactContext: ReactApplicationContext,
    ): List<ViewManager<in Nothing, in Nothing>> = emptyList()
}

internal class LibertyControlModule(
    private val context: ReactApplicationContext,
    private val owner: LibertyControlOwner,
) : ReactContextBaseJavaModule(context) {
    private val diagnosticClient = Any()
    private val sdp = AndroidSdpDiagnostic(context.applicationContext, owner)
    private var detach: (() -> Unit)? = null

    override fun getName() = "LibertyControl"

    override fun initialize() {
        super.initialize()
        detach = owner.observe {
            if (context.hasActiveReactInstance()) {
                context.emitDeviceEvent("libertyControlSnapshot", it.toWire())
            }
        }
    }

    override fun invalidate() {
        owner.cancelRfcommProbe(diagnosticClient)
        owner.clearModeDiagnostic(diagnosticClient)
        sdp.dispose()
        detach?.invoke()
        detach = null
        super.invalidate()
    }

    // RN NativeEventEmitter hooks. Listener removal never changes application ownership.
    @ReactMethod fun addListener(@Suppress("UNUSED_PARAMETER") name: String) = Unit
    @ReactMethod fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Double) = Unit

    @ReactMethod fun getWidgetSnapshot(promise: Promise) =
        owner.widgetSnapshot { promise.resolve(it.toWire()) }

    @ReactMethod fun getSnapshot(promise: Promise) =
        owner.snapshot { promise.resolve(it.toWire()) }

    @ReactMethod fun listBondedCandidates(promise: Promise) =
        owner.list { promise.resolve(it.toWire(BondedList::toWire)) }

    @ReactMethod fun getRememberedSelection(promise: Promise) =
        owner.rememberedSelection {
            promise.resolve(map {
                putString("ownerEpoch", it.ownerEpoch)
                integer("generation", it.generation)
                stringOrNull("candidateId", it.candidateId?.value)
            })
        }

    @ReactMethod fun connect(id: String, promise: Promise) =
        owner.connect(CandidateId(id)) { promise.resolve(it.toWire(Snapshot::toWire)) }

    @ReactMethod fun connectReadOnly(id: String, promise: Promise) =
        owner.connectReadOnly(CandidateId(id)) { promise.resolve(it.toWire(Snapshot::toWire)) }

    @ReactMethod fun lookupSdpServices(id: String, promise: Promise) =
        sdp.lookup(CandidateId(id)) { result ->
            promise.resolve(result.toWire { evidence ->
                map {
                    putArray("cachedUuids", evidence.cachedUuids?.toWire())
                    putArray("observedUuids", evidence.observedUuids?.toWire())
                    putString("channelMapping", "unverified")
                }
            })
        }

    @ReactMethod fun probeRfcomm(id: String, requestId: String, promise: Promise) =
        owner.probeRfcomm(diagnosticClient, requestId, CandidateId(id)) { result ->
            promise.resolve(result.toWire { map { putString("outcome", "connectedAndClosed") } })
        }

    @ReactMethod fun probeA3957State(id: String, requestId: String, promise: Promise) =
        owner.probeA3957State(diagnosticClient, requestId, CandidateId(id)) { result ->
            promise.resolve(result.toWire { map { putString("outcome", "validA3957StateObserved") } })
        }

    @ReactMethod fun probeA3957Passive(id: String, requestId: String, promise: Promise) =
        owner.probeA3957Passive(diagnosticClient, requestId, CandidateId(id)) { result ->
            promise.resolve(result.toWire { map { putString("outcome", "validA3957StateObserved") } })
        }

    @ReactMethod fun cancelRfcommProbe(requestId: String) {
        owner.cancelRfcommProbe(diagnosticClient, requestId)
    }

    @ReactMethod fun disconnectControl(promise: Promise) =
        owner.disconnect { promise.resolve(it.toWire(Snapshot::toWire)) }

    @ReactMethod fun refresh(promise: Promise) =
        owner.refresh { promise.resolve(it.toWire(Snapshot::toWire)) }

    @ReactMethod fun tryAmbient(target: String, epoch: String, generation: Double, promise: Promise) {
        val mode = Ambient.entries.firstOrNull { it.wire == target }
        if (mode == null) { promise.resolve("blocked"); return }
        owner.tryAmbient(mode, epoch, generation) { promise.resolve(it) }
    }

    @ReactMethod fun markThisPhone(epoch: String, generation: Double, id: String, promise: Promise) =
        owner.markThisPhone(epoch, generation, HostId(id)) { promise.resolve(it) }

    @ReactMethod fun setHostConnection(
        epoch: String, generation: Double, id: String, connect: Boolean, expectedSecondary: String?, promise: Promise,
    ) = owner.setHostConnection(epoch, generation, HostId(id), connect, expectedSecondary?.let(::HostId)) {
        promise.resolve(it)
    }

    @ReactMethod fun refreshHosts(epoch: String, generation: Double, promise: Promise) =
        owner.refreshHosts(epoch, generation) { promise.resolve(it) }

    @ReactMethod fun refreshAmbient(epoch: String, generation: Double, promise: Promise) =
        owner.refreshAmbient(epoch, generation) { promise.resolve(it) }

    @ReactMethod fun modeDiagnostic(action: String, epoch: String, generation: Double, promise: Promise) {
        val command = when (action) {
            "capture" -> ModeAction.CAPTURE
            "compare" -> ModeAction.COMPARE
            "clear" -> ModeAction.CLEAR
            else -> { promise.resolve(false); return }
        }
        owner.modeDiagnostic(diagnosticClient, command, epoch, generation) { promise.resolve(it) }
    }

    @ReactMethod fun permissionRequestCompleted(result: String, promise: Promise) {
        val hint = when (result) {
            "denied" -> Permission.DENIED
            "never_ask_again" -> Permission.BLOCKED
            else -> Permission.UNKNOWN
        }
        owner.permissionRequested(hint) { promise.resolve(null) }
    }

    @ReactMethod fun openControlApp(promise: Promise) {
        try {
            val launch = Intent(Intent.ACTION_VIEW, Uri.parse("libertycontrol://headphones"))
                .setPackage(context.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(launch)
            promise.resolve(null)
        } catch (_: RuntimeException) {
            promise.reject("internal", "Liberty Control could not be opened.")
        }
    }

    @ReactMethod fun openBluetoothSettings(promise: Promise) {
        try {
            context.startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            promise.resolve(null)
        } catch (_: RuntimeException) {
            promise.reject("internal", "Bluetooth settings could not be opened.")
        }
    }
}

private fun List<String>.toWire() = Arguments.createArray().apply {
    for (uuid in this@toWire) pushString(uuid)
}
private inline fun map(fill: WritableMap.() -> Unit): WritableMap = Arguments.createMap().apply(fill)
private fun WritableMap.integer(key: String, value: Long) {
    require(value in 0..9_007_199_254_740_991L)
    putDouble(key, value.toDouble())
}
private fun WritableMap.stringOrNull(key: String, value: String?) {
    if (value == null) putNull(key) else putString(key, value)
}
private fun WritableMap.mapOrNull(key: String, value: WritableMap?) {
    if (value == null) putNull(key) else putMap(key, value)
}
private fun <T> Observed<T>.toWire(fill: WritableMap.(T) -> Unit): WritableMap = map {
    integer("observedAtMs", observedAtMs)
    fill(value)
}

private fun BridgeError.toWire() = map {
    putString("code", code)
    putString("operation", operation.wire)
}
private fun <T> ResultDto<T>.toWire(wire: (T) -> WritableMap) = map {
    when (val result = this@toWire) {
        is ResultDto.Ok -> {
            putBoolean("ok", true)
            putMap("value", wire(result.value))
        }
        is ResultDto.Failed -> {
            putBoolean("ok", false)
            putMap("error", result.error.toWire())
        }
    }
}
private fun BondedList.toWire() = map {
    putString("ownerEpoch", ownerEpoch)
    integer("generation", generation)
    putArray("history", history.map { it.value }.toWire())
    putArray("candidates", Arguments.createArray().apply {
        candidates.forEach { candidate ->
            pushMap(map {
                putString("id", candidate.id.value)
                putString("label", candidate.label)
                candidate.displayAddress?.let { putString("displayAddress", it) }
            })
        }
    })
}
private fun BatteryReadingDto.toWire() = map {
    putInt("value", value)
    when (val reading = this@toWire) {
        is BatteryReadingDto.Percent -> putString("scale", "percent")
        is BatteryReadingDto.Steps -> {
            putString("scale", "steps")
            putInt("max", reading.max)
        }
    }
}
private fun ModeDiagnostic.toWire() = map {
    when (val diagnostic = this@toWire) {
        ModeDiagnostic.BaselineSaved -> putString("kind", "baselineSaved")
        ModeDiagnostic.NoNewerFrame -> putString("kind", "noNewerFrame")
        is ModeDiagnostic.Summary -> when (val comparison = diagnostic.comparison) {
            is A3957ModeComparison.Inconclusive -> {
                putString("kind", "inconclusive")
                putString("reason", comparison.name.lowercase(Locale.ROOT))
            }
            is A3957ModeComparison.Compared -> {
                putString("kind", "compared")
                putString("before", Ambient.valueOf(comparison.before.name).wire)
                putString("after", Ambient.valueOf(comparison.after.name).wire)
                putArray("changedSettings", comparison.changedSettings.map { it.name.lowercase(Locale.ROOT) }.toWire())
                putBoolean("windDetectionChanged", comparison.windDetectionChanged)
            }
        }
    }
}

private fun Snapshot.toWire() = map {
    putString("ownerEpoch", ownerEpoch)
    integer("generation", generation)
    integer("revision", revision)
    putMap("bluetooth", map {
        putString("permission", bluetooth.permission.wire)
        putString("adapter", bluetooth.adapter.name.lowercase(Locale.ROOT))
    })
    putMap("channel", map {
        putString("phase", channel.phase.wire)
        stringOrNull("candidateId", channel.candidateId?.value)
        stringOrNull("deviceName", channel.deviceName)
        mapOrNull("error", channel.error?.toWire())
    })
    mapOrNull("profile", profile?.let {
        map {
            putString("model", it.model)
            integer("validatedAtMs", it.validatedAtMs)
        }
    })
    mapOrNull("battery", battery?.toWire {
        putMap("value", map {
            mapOrNull("left", it.left?.toWire())
            mapOrNull("right", it.right?.toWire())
            mapOrNull("case", it.case?.toWire())
        })
    })
    putBoolean("modeIoBusy", modeIoBusy)
    putString("awaitingMode", awaitingMode?.wire)
    mapOrNull("modeDiagnostic", modeDiagnostic?.toWire())
    mapOrNull("ambient", ambient?.toWire { putString("value", it.wire) })
    putMap("multipoint", map {
        putString("capability", multipoint.capability.wire)
        mapOrNull("enabled", multipoint.enabled?.toWire { putBoolean("value", it) })
        putString("hostsCapability", multipoint.hostsCapability.wire)
        mapOrNull("hosts", multipoint.hosts?.toWire { hosts ->
            putArray("value", Arguments.createArray().apply {
                hosts.forEach { host ->
                    pushMap(map {
                        putString("id", host.id.value)
                        stringOrNull("label", host.label)
                        putBoolean("thisPhone", host.thisPhone)
                        host.connected?.let { putBoolean("connected", it) }
                    })
                }
            })
        })
    })
}
