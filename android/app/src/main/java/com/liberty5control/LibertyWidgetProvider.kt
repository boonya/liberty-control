package com.liberty5control

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

class LibertyWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
      context: Context,
      appWidgetManager: AppWidgetManager,
      appWidgetIds: IntArray,
  ) {
    val launchIntent = Intent.makeMainActivity(
        ComponentName(context, MainActivity::class.java),
    )
    val openApp = PendingIntent.getActivity(context, 0, launchIntent, PendingIntent.FLAG_IMMUTABLE)
    val views = RemoteViews(context.packageName, R.layout.liberty_widget).apply {
      setOnClickPendingIntent(R.id.liberty_widget_root, openApp)
    }
    appWidgetManager.updateAppWidget(appWidgetIds, views)
  }
}
