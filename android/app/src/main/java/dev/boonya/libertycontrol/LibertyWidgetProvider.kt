package dev.boonya.libertycontrol

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import dev.boonya.libertycontrol.integration.Snapshot
import com.reactnativeandroidwidget.RNWidgetProvider

class LibertyWidgetProvider : RNWidgetProvider() {
    companion object {
        private val main = Handler(Looper.getMainLooper())
        private var pending: Runnable? = null
        private var last: List<Any?>? = null

        internal fun publish(context: Context, snapshot: Snapshot) {
            val display = listOf(snapshot.channel.phase, snapshot.channel.error, snapshot.channel.deviceName, snapshot.bluetooth,
                snapshot.battery?.value, snapshot.ambient?.value, snapshot.multipoint.enabled?.value,
                snapshot.multipoint.hosts?.value, snapshot.modeIoBusy, snapshot.awaitingMode)
            main.post {
                if (display != last) {
                    last = display
                    pending?.let(main::removeCallbacks)
                    val task = Runnable {
                        val manager = AppWidgetManager.getInstance(context)
                        val ids = manager.getAppWidgetIds(ComponentName(context, LibertyWidgetProvider::class.java))
                        if (ids.isNotEmpty()) LibertyWidgetProvider().onUpdate(context, manager, ids)
                    }
                    pending = task
                    main.postDelayed(task, 150)
                }
            }
        }
    }
}
