package dev.boonya.libertycontrol.integration

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.SystemClock
import dev.boonya.libertycontrol.bluetooth.AndroidClassicBluetooth
import dev.boonya.libertycontrol.bluetooth.CandidateId

internal data class SdpEvidence(val cachedUuids: List<String>?, val observedUuids: List<String>?)

/** Independent of the control transport. All request/receiver state is confined to the main looper. */
@SuppressLint("MissingPermission") // Owner checks access; platform calls also handle revocation races.
internal class AndroidSdpDiagnostic(private val app: Context, private val owner: LibertyControlOwner) {
    private val main = Handler(Looper.getMainLooper())
    private var pending: Lookup? = null
    private var disposed = false

    private inner class Lookup(val reply: (ResultDto<SdpEvidence>) -> Unit) {
        val deadline = SystemClock.elapsedRealtime() + TIMEOUT_MS
        val timeout = Runnable { finish(this, failure("timeout")) }
        var device: BluetoothDevice? = null
        var cached: List<String>? = null
        var registered = false
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                val expected = device ?: return
                if (pending !== this@Lookup || intent.action != BluetoothDevice.ACTION_UUID) return
                try {
                    if (intent.peer() != expected) return
                    val error = accessError(expected)
                    finish(this@Lookup, if (error == null) {
                        ResultDto.Ok(SdpEvidence(cached, intent.uuids()))
                    } else failure(error))
                } catch (_: SecurityException) {
                    finish(this@Lookup, failure("permissionDenied"))
                } catch (_: RuntimeException) {
                    finish(this@Lookup, failure("internal"))
                }
            }
        }
    }

    fun lookup(id: CandidateId, reply: (ResultDto<SdpEvidence>) -> Unit) {
        main.post {
            if (disposed || pending != null) {
                reply(failure(if (disposed) "cancelled" else "busy"))
                return@post
            }
            val request = Lookup(reply)
            pending = request
            main.postDelayed(request.timeout, TIMEOUT_MS)
            owner.resolveSdpCandidate(id) { resolved ->
                main.post {
                    if (pending === request) {
                        if (SystemClock.elapsedRealtime() >= request.deadline) {
                            finish(request, failure("timeout"))
                        } else when (resolved) {
                            is ResultDto.Ok -> start(request, AndroidClassicBluetooth.platformDevice(resolved.value))
                            is ResultDto.Failed -> finish(request, resolved)
                        }
                    }
                }
            }
        }
    }

    fun dispose() {
        main.post {
            disposed = true
            pending?.let { finish(it, failure("cancelled")) }
        }
    }

    private fun start(request: Lookup, device: BluetoothDevice?) {
        try {
            val error = if (device == null) "candidateNotFound" else accessError(device)
            if (device == null || error != null) {
                finish(request, failure(error ?: "candidateNotFound"))
                return
            }
            request.cached = device.uuids?.toUuidStrings()
            request.device = device
            val filter = IntentFilter(BluetoothDevice.ACTION_UUID)
            // This protected broadcast comes from the privileged Bluetooth process.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                app.registerReceiver(request.receiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                app.registerReceiver(request.receiver, filter)
            }
            request.registered = true
            if (SystemClock.elapsedRealtime() >= request.deadline) {
                finish(request, failure("timeout"))
            } else if (!device.fetchUuidsWithSdp()) {
                finish(request, failure(accessError(device) ?: "transportFailure"))
            }
        } catch (_: SecurityException) {
            finish(request, failure("permissionDenied"))
        } catch (_: RuntimeException) {
            finish(request, failure("internal"))
        }
    }

    private fun accessError(device: BluetoothDevice): String? {
        val adapter = app.getSystemService(BluetoothManager::class.java)?.adapter ?: return "adapterUnavailable"
        return when {
            adapter.state != BluetoothAdapter.STATE_ON -> "adapterOff"
            device.bondState != BluetoothDevice.BOND_BONDED -> "candidateNotFound"
            else -> null
        }
    }

    private fun finish(request: Lookup, result: ResultDto<SdpEvidence>) {
        if (pending !== request) return
        pending = null
        main.removeCallbacks(request.timeout)
        if (request.registered) app.unregisterReceiver(request.receiver)
        request.device = null
        request.cached = null
        request.reply(if (SystemClock.elapsedRealtime() >= request.deadline) failure("timeout") else result)
    }

    @Suppress("DEPRECATION")
    private fun Intent.peer(): BluetoothDevice? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
            getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
        else getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)

    @Suppress("DEPRECATION")
    private fun Intent.uuids(): List<String>? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
            getParcelableArrayExtra(BluetoothDevice.EXTRA_UUID, ParcelUuid::class.java)?.toUuidStrings()
        else getParcelableArrayExtra(BluetoothDevice.EXTRA_UUID)
            ?.mapNotNull { it as? ParcelUuid }?.toTypedArray()?.toUuidStrings()

    private fun Array<out ParcelUuid>.toUuidStrings() = mapNotNull { it?.uuid?.toString() }.distinct().sorted()

    private companion object {
        const val TIMEOUT_MS = 15_000L
        fun failure(code: String) = ResultDto.Failed(BridgeError(code, Operation.SDP))
    }
}
