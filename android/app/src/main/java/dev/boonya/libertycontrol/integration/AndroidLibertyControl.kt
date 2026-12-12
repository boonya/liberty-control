package dev.boonya.libertycontrol.integration

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import dev.boonya.libertycontrol.LibertyWidgetProvider
import dev.boonya.libertycontrol.bluetooth.AndroidClassicBluetooth
import dev.boonya.libertycontrol.bluetooth.BondedDevices

/** One instance for the Application, independent of the RN lifecycle. */
internal class AndroidLibertyControl(context: Context) {
    private val app = context.applicationContext
    private val bluetooth = AndroidClassicBluetooth(app)
    private val prefs = app.getSharedPreferences("libertyControl_selection", Context.MODE_PRIVATE)
    val owner = LibertyControlOwner(
        BondedDevices(bluetooth),
        selection = object : SelectionStore {
            override fun load(): String? = prefs.getString("validated_native_key", null)
            override fun loadPhoneTag(nativeKey: String): String? =
                prefs.getString("this_phone:$nativeKey", null)

            override fun savePhoneTag(nativeKey: String, tag: String): Boolean {
                prefs.edit().putString("this_phone:$nativeKey", tag).apply()
                return true
            }

            override fun loadHistory(): List<String> =
                prefs.getString("validated_history", null)?.split("\n") ?: super.loadHistory()

            override fun save(nativeKey: String) {
                val history = (listOf(nativeKey) + loadHistory()).distinct().take(12)
                prefs.edit().putString("validated_native_key", nativeKey)
                    .putString("validated_history", history.joinToString("\n")).apply()
            }
        },
        // No service UUID or correlation rule has been verified on physical A3957 hardware.
        verifiedProfile = null,
    )

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                BluetoothAdapter.ACTION_STATE_CHANGED -> {
                    val state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
                    owner.systemChanged(adapterTurningOff =
                        state == BluetoothAdapter.STATE_TURNING_OFF || state == BluetoothAdapter.STATE_OFF)
                }
                BluetoothDevice.ACTION_BOND_STATE_CHANGED -> {
                    val bond = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR)
                    owner.systemChanged(unbondedKey = if (bond == BluetoothDevice.BOND_NONE) key(intent) else null)
                }
                BluetoothDevice.ACTION_ACL_DISCONNECTED -> owner.systemChanged(lostKey = key(intent))
            }
        }
    }

    init {
        owner.observe { LibertyWidgetProvider.publish(app, it) }
        val filter = IntentFilter().apply {
            addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
            addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
            addAction(BluetoothDevice.ACTION_ACL_DISCONNECTED)
        }
        // Bluetooth protected broadcasts may come from a privileged process outside the system UID.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            app.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            app.registerReceiver(receiver, filter)
        }
    }

    @SuppressLint("MissingPermission")
    private fun key(intent: Intent): String? {
        if (!bluetooth.hasConnectPermission()) return null
        return try {
            val device = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra<BluetoothDevice>(BluetoothDevice.EXTRA_DEVICE)
            }
            device?.address
        } catch (_: SecurityException) {
            null
        }
    }
}
