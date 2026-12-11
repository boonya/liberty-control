package com.liberty5control

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.text.format.DateFormat
import android.widget.RemoteViews
import com.liberty5control.bluetooth.AdapterAccess
import com.liberty5control.integration.Ambient
import com.liberty5control.integration.BatteryReadingDto
import com.liberty5control.integration.Permission
import com.liberty5control.integration.Phase
import com.liberty5control.integration.Snapshot
import java.util.Date

class LibertyWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        render(context, manager, ids, latest)
    }

    companion object {
        private data class Display(
            val status: Int = R.string.widget_disconnected,
            val lines: List<String> = emptyList(),
        )

        // Process-only. A widget broadcast never creates or connects a Bluetooth session.
        private var latest = Display()
        private val main = Handler(Looper.getMainLooper())

        internal fun publish(context: Context, snapshot: Snapshot) {
            val next = display(context, snapshot)
            main.post {
                if (latest != next) {
                    latest = next
                    val manager = AppWidgetManager.getInstance(context)
                    render(context, manager, manager.getAppWidgetIds(
                        ComponentName(context, LibertyWidgetProvider::class.java),
                    ), next)
                }
            }
        }

        private fun display(context: Context, s: Snapshot): Display {
            if (s.bluetooth.permission != Permission.GRANTED || s.bluetooth.adapter != AdapterAccess.ON ||
                s.channel.error != null) return Display()
            return when (s.channel.phase) {
                Phase.CONNECTING, Phase.VALIDATING -> Display(R.string.widget_connecting)
                Phase.READY, Phase.READ_ONLY_OBSERVED -> {
                    val battery = s.battery?.value
                    val mode = when (s.ambient?.value) {
                        Ambient.ANC -> R.string.widget_anc
                        Ambient.NORMAL -> R.string.widget_normal
                        Ambient.TRANSPARENCY -> R.string.widget_transparency
                        null -> R.string.widget_unknown
                    }
                    val date = listOfNotNull(s.battery?.observedAtMs, s.ambient?.observedAtMs).minOrNull()
                    Display(R.string.widget_observed, listOfNotNull(
                        context.getString(R.string.widget_battery, level(context, battery?.left),
                            level(context, battery?.right), level(context, battery?.case)),
                        context.getString(mode),
                        date?.let {
                            val time = Date(it)
                            context.getString(R.string.widget_sample_time,
                                DateFormat.getDateFormat(context).format(time),
                                DateFormat.getTimeFormat(context).format(time))
                        },
                    ))
                }
                else -> Display()
            }
        }

        private fun level(context: Context, reading: BatteryReadingDto?): String = when (reading) {
            is BatteryReadingDto.Steps -> context.getString(R.string.widget_steps, reading.value, reading.max)
            is BatteryReadingDto.Percent -> context.getString(R.string.widget_percent, reading.value)
            null -> "—"
        }

        private fun render(context: Context, manager: AppWidgetManager, ids: IntArray, display: Display) {
            if (ids.isEmpty()) return
            val launchIntent = Intent.makeMainActivity(ComponentName(context, MainActivity::class.java))
            val openApp = PendingIntent.getActivity(context, 0, launchIntent, PendingIntent.FLAG_IMMUTABLE)
            val views = RemoteViews(context.packageName, R.layout.liberty_widget).apply {
                setTextViewText(R.id.liberty_widget_status,
                    (listOf(context.getString(display.status)) + display.lines).joinToString("\n"))
                setOnClickPendingIntent(R.id.liberty_widget_root, openApp)
            }
            manager.updateAppWidget(ids, views)
        }
    }
}
