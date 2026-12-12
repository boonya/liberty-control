package dev.boonya.libertycontrol.bluetooth

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Looper
import dev.boonya.libertycontrol.transport.RfcommSocket
import dev.boonya.libertycontrol.transport.TransportError
import dev.boonya.libertycontrol.transport.TransportFailure
import java.util.UUID

/** No discovery, pairing, permission requests, or OS audio connection management. */
internal class AndroidClassicBluetooth(context: Context) : ClassicBluetooth {
    private val appContext = context.applicationContext

    override fun checkWorkerThread() {
        check(Looper.myLooper() != Looper.getMainLooper()) {
            "Bluetooth operations require an I/O worker"
        }
    }

    override fun hasConnectPermission(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            appContext.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun requireConnectPermission() {
        if (!hasConnectPermission()) throw TransportFailure(TransportError.PERMISSION_DENIED)
    }

    private fun adapter(): BluetoothAdapter? =
        appContext.getSystemService(BluetoothManager::class.java)?.adapter

    @SuppressLint("MissingPermission") // Runtime check; the transport/directory also catch revocation races.
    override fun adapterAccess(): AdapterAccess {
        requireConnectPermission()
        val adapter = adapter() ?: return AdapterAccess.UNAVAILABLE
        return if (adapter.isEnabled) AdapterAccess.ON else AdapterAccess.OFF
    }

    @SuppressLint("MissingPermission")
    private fun enabledAdapter(): BluetoothAdapter {
        requireConnectPermission()
        val adapter = adapter() ?: throw TransportFailure(TransportError.ADAPTER_UNAVAILABLE)
        if (!adapter.isEnabled) throw TransportFailure(TransportError.ADAPTER_OFF)
        return adapter
    }

    @SuppressLint("MissingPermission")
    override fun bondedDevices(): List<BondedDevice> {
        val adapter = enabledAdapter()
        requireConnectPermission()
        val devices = adapter.bondedDevices.mapNotNull { device ->
            requireConnectPermission()
            if (device.bondState != BluetoothDevice.BOND_BONDED) return@mapNotNull null
            val key = device.address
            requireConnectPermission()
            AndroidBondedDevice(device, key, device.name)
        }
        // Do not turn an adapter-off race into a successful empty enumeration.
        enabledAdapter()
        return devices
    }

    private inner class AndroidBondedDevice(
        val device: BluetoothDevice,
        override val nativeKey: String,
        override val label: String?,
    ) : BondedDevice {
        @SuppressLint("MissingPermission")
        override fun createSecureRfcommSocket(serviceUuid: UUID): RfcommSocket {
            enabledAdapter()
            requireConnectPermission()
            if (device.bondState != BluetoothDevice.BOND_BONDED) {
                throw TransportFailure(TransportError.CANDIDATE_NOT_FOUND)
            }
            requireConnectPermission()
            return AndroidRfcommSocket(device.createRfcommSocketToServiceRecord(serviceUuid))
        }
    }

    companion object {
        fun platformDevice(candidate: BondedDevice): BluetoothDevice? =
            (candidate as? AndroidBondedDevice)?.device
    }

    private inner class AndroidRfcommSocket(private val socket: BluetoothSocket) : RfcommSocket {
        @SuppressLint("MissingPermission")
        override fun connect() {
            enabledAdapter()
            requireConnectPermission()
            socket.connect()
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            requireConnectPermission()
            return socket.inputStream.read(buffer, offset, length)
        }

        override fun write(buffer: ByteArray, offset: Int, length: Int) {
            requireConnectPermission()
            socket.outputStream.write(buffer, offset, length)
        }

        // Do not gate cleanup on the permission; it is also needed after revocation.
        override fun close() = socket.close()
    }
}
