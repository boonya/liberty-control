package dev.boonya.libertycontrol.bluetooth

import dev.boonya.libertycontrol.transport.RfcommSocket
import dev.boonya.libertycontrol.transport.TransportError
import dev.boonya.libertycontrol.transport.TransportFailure
import java.util.UUID

@JvmInline
internal value class CandidateId(val value: String)

internal data class BondedCandidate(val id: CandidateId, val label: String, val displayAddress: String? = null) {
    // Keep diagnostic stringification free of raw device addresses.
    override fun toString() = "BondedCandidate(id=$id, label=$label)"
}

internal enum class AdapterAccess { UNKNOWN, UNAVAILABLE, OFF, ON }
internal data class BluetoothAccess(val connectGranted: Boolean, val adapter: AdapterAccess)

internal interface ClassicBluetooth {
    /** Reject the UI thread in production; callers also keep work off the owner reducer. */
    fun checkWorkerThread()
    fun hasConnectPermission(): Boolean
    fun adapterAccess(): AdapterAccess
    fun bondedDevices(): List<BondedDevice>
}

internal interface BondedDevice {
    /** Native-only key for mapping and for an eventual selection store; never serialize it. */
    val nativeKey: String
    val label: String?
    fun createSecureRfcommSocket(serviceUuid: UUID): RfcommSocket
}

/** Create one directory per owner epoch. These synchronous APIs are for an I/O worker. */
internal class BondedDevices(private val bluetooth: ClassicBluetooth) {
    private val mapLock = Any()
    private val idsByKey = mutableMapOf<String, CandidateId>()
    private val keysById = mutableMapOf<CandidateId, String>()

    fun checkWorkerThread() = bluetooth.checkWorkerThread()

    fun readAccess(): BluetoothAccess {
        bluetooth.checkWorkerThread()
        return try {
            if (bluetooth.hasConnectPermission()) {
                BluetoothAccess(true, bluetooth.adapterAccess())
            } else {
                BluetoothAccess(false, AdapterAccess.UNKNOWN)
            }
        } catch (_: SecurityException) {
            BluetoothAccess(false, AdapterAccess.UNKNOWN)
        } catch (e: TransportFailure) {
            if (e.code != TransportError.PERMISSION_DENIED) throw e
            BluetoothAccess(false, AdapterAccess.UNKNOWN)
        } catch (_: RuntimeException) {
            throw TransportFailure(TransportError.INTERNAL)
        }
    }

    fun list(): List<BondedCandidate> = listWithSelection(null).first

    fun listWithSelection(nativeKey: String?): Pair<List<BondedCandidate>, CandidateId?> =
        listWithHistory(emptyList(), nativeKey).let { (items, _, preferred) -> items to preferred }

    /** List and remap successful connections against the same system bond view. */
    fun listWithHistory(nativeKeys: List<String>, preferredKey: String?): Triple<List<BondedCandidate>, List<CandidateId>, CandidateId?> =
        withBondedSnapshot { devices ->
            val candidates = devices.map { device ->
                val safeLabel = device.label?.trim()?.takeUnless {
                    it.isBlank() || MAC_ADDRESS.containsMatchIn(it) ||
                        it.contains(device.nativeKey, ignoreCase = true)
                } ?: "Bluetooth device"
                val displayAddress = device.nativeKey.takeIf(MAC_ADDRESS::matches)?.replace('-', ':')?.uppercase()
                    ?.takeUnless { it == "00:00:00:00:00:00" || it == "02:00:00:00:00:00" }
                BondedCandidate(idsByKey.getValue(device.nativeKey), safeLabel, displayAddress)
            }
            val history = (listOfNotNull(preferredKey) + nativeKeys).mapNotNull { idsByKey[it] }.distinct()
            Triple(candidates, history, idsByKey[preferredKey])
        }

    /** Recheck a mapped candidate against the live system bond, including on foreground. */
    fun resolve(id: CandidateId): BondedDevice = withBondedSnapshot { devices ->
        val key = keysById[id]
        devices.firstOrNull { it.nativeKey == key }
            ?: throw TransportFailure(TransportError.CANDIDATE_NOT_FOUND)
    }

    /** Invalidate an old token even if the device has already been bonded again. */
    fun forget(nativeKey: String) {
        bluetooth.checkWorkerThread()
        synchronized(mapLock) { idsByKey.remove(nativeKey)?.let { keysById.remove(it) } }
    }

    /** This performs no storage or connection. */
    fun remapNativeKey(nativeKey: String): CandidateId? =
        withBondedSnapshot { idsByKey[nativeKey] }

    private fun <T> withBondedSnapshot(use: (List<BondedDevice>) -> T): T {
        bluetooth.checkWorkerThread()
        // Serialize snapshot reconciliation so an older enumeration cannot repopulate the map.
        return synchronized(mapLock) {
            try {
                if (!bluetooth.hasConnectPermission()) {
                    throw TransportFailure(TransportError.PERMISSION_DENIED)
                }
                when (bluetooth.adapterAccess()) {
                    AdapterAccess.ON -> Unit
                    AdapterAccess.UNAVAILABLE -> throw TransportFailure(TransportError.ADAPTER_UNAVAILABLE)
                    AdapterAccess.OFF -> throw TransportFailure(TransportError.ADAPTER_OFF)
                    AdapterAccess.UNKNOWN -> throw TransportFailure(TransportError.INTERNAL)
                }
                val devices = bluetooth.bondedDevices()
                val keys = devices.mapTo(mutableSetOf()) { it.nativeKey }
                val ids = idsByKey.entries.iterator()
                while (ids.hasNext()) {
                    val entry = ids.next()
                    if (entry.key !in keys) {
                        keysById.remove(entry.value)
                        ids.remove()
                    }
                }
                for (key in keys) {
                    if (key !in idsByKey) {
                        val id = CandidateId(UUID.randomUUID().toString())
                        idsByKey[key] = id
                        keysById[id] = key
                    }
                }
                use(devices)
            } catch (_: SecurityException) {
                throw TransportFailure(TransportError.PERMISSION_DENIED)
            } catch (_: RuntimeException) {
                throw TransportFailure(TransportError.INTERNAL)
            }
        }
    }

    private companion object {
        val MAC_ADDRESS = Regex("(?i)[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}")
    }
}
