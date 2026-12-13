package com.lifeos.launcher

import android.app.Activity
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetHostView
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.Intent
import android.os.Bundle
import android.util.SizeF
import android.widget.LinearLayout
import kotlin.math.roundToInt

internal class DashboardWidgets(
    private val activity: Activity,
    state: Bundle?,
    private val added: (Int) -> Unit
) {
    private val manager by lazy { AppWidgetManager.getInstance(activity) }
    private val host by lazy { AppWidgetHost(activity, HOST_ID) }
    private val preferences by lazy { activity.store() }
    private val views = mutableMapOf<Int, AppWidgetHostView>()
    private val sizes = mutableMapOf<Int, Pair<Int, Int>>()
    private var pendingId = state?.getInt("dashboard_pending_widget", AppWidgetManager.INVALID_APPWIDGET_ID)
        ?: AppWidgetManager.INVALID_APPWIDGET_ID
    private var listening = false

    fun save(out: Bundle) {
        out.putInt("dashboard_pending_widget", pendingId)
    }

    fun start() {
        if (!listening) listening = runCatching { host.startListening() }.isSuccess
    }

    fun stop() {
        if (listening) host.stopListening()
        listening = false
    }

    private fun providerLabel(info: AppWidgetProviderInfo): String {
        val application = runCatching {
            activity.packageManager.getApplicationInfo(info.provider.packageName, 0)
                .loadLabel(activity.packageManager).toString()
        }.getOrNull()
        val widget = info.loadLabel(activity.packageManager).orEmpty().ifBlank { info.provider.shortClassName }
        return if (application.isNullOrBlank() || application.equals(widget, true)) widget else "$application · $widget"
    }

    fun title(id: Int) = manager.getAppWidgetInfo(id)?.let(::providerLabel) ?: "Unavailable widget"

    fun pick(packageName: String? = null) {
        if (pendingId != AppWidgetManager.INVALID_APPWIDGET_ID) return
        val providers = manager.installedProviders.filter { provider ->
            (packageName == null || provider.provider.packageName == packageName) &&
                provider.widgetCategory and AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN != 0
        }.map { it to providerLabel(it) }.sortedBy { it.second.lowercase(java.util.Locale.getDefault()) }
        if (providers.isEmpty()) {
            activity.message(if (packageName == null) "No home-screen widgets are available."
                else "This app exposes no home-screen widgets on this phone.")
            return
        }
        activity.choose("Add Android widget", providers.map { it.second }) {
            val provider = providers[it].first
            val id = host.allocateAppWidgetId()
            pendingId = id
            try {
                if (manager.bindAppWidgetIdIfAllowed(id, provider.profile, provider.provider, null)) {
                    configureOrAdd(id)
                } else {
                    @Suppress("DEPRECATION")
                    activity.startActivityForResult(Intent(AppWidgetManager.ACTION_APPWIDGET_BIND)
                        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_PROVIDER, provider.provider)
                        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_PROVIDER_PROFILE, provider.profile), BIND)
                }
            } catch (_: RuntimeException) {
                discard()
                activity.message("Android could not bind this widget.")
            }
        }
    }

    fun result(request: Int, result: Int): Boolean {
        if (request != BIND && request != CONFIGURE) return false
        val id = pendingId
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return true
        if (result != Activity.RESULT_OK) discard()
        else if (request == BIND) configureOrAdd(id)
        else finish(id)
        return true
    }

    private fun configureOrAdd(id: Int) {
        val info = manager.getAppWidgetInfo(id)
        if (info == null) {
            discard()
            return
        }
        if (info.configure != null) {
            try {
                host.startAppWidgetConfigureActivityForResult(activity, id, 0, CONFIGURE, null)
            } catch (_: RuntimeException) {
                discard()
                activity.message("This widget’s setup could not be opened.")
            }
        } else finish(id)
    }

    private fun finish(id: Int) {
        pendingId = AppWidgetManager.INVALID_APPWIDGET_ID
        if (manager.getAppWidgetInfo(id) != null) added(id) else host.deleteAppWidgetId(id)
    }

    private fun discard() {
        if (pendingId == AppWidgetManager.INVALID_APPWIDGET_ID) return
        host.deleteAppWidgetId(pendingId)
        pendingId = AppWidgetManager.INVALID_APPWIDGET_ID
    }

    fun remove(id: Int) {
        views.remove(id)
        sizes.remove(id)
        host.deleteAppWidgetId(id)
        preferences.edit().remove(sizeKey(id)).apply()
    }

    fun resize(id: Int, redraw: () -> Unit) {
        val label = listOf("Widget default", "160 dp", "240 dp", "360 dp")
        val heights = listOf(0, 160, 240, 360)
        activity.choose("Widget height", label) {
            preferences.edit().putInt(sizeKey(id), heights[it]).apply()
            redraw()
        }
    }

    fun place(id: Int, container: LinearLayout) {
        val info = manager.getAppWidgetInfo(id)
        if (info == null) {
            container.label("This widget is unavailable.")
            return
        }
        val density = activity.resources.displayMetrics.density
        val suggested = (info.minHeight / density).roundToInt().coerceAtLeast(64)
        val minResize = (info.minResizeHeight / density).roundToInt().takeIf { it > 0 } ?: suggested
        val height = preferences.getInt(sizeKey(id), 0).takeIf { it > 0 }?.coerceAtLeast(minResize) ?: suggested
        val view = views.getOrPut(id) { host.createView(activity, id, info) }
        (view.parent as? LinearLayout)?.removeView(view)
        container.addView(view, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, activity.dp(height)))
        view.post {
            if (view.parent != container || view.width <= 0) return@post
            val width = (view.width / density).roundToInt()
            val dimensions = width to height
            if (sizes.put(id, dimensions) != dimensions) {
                if (android.os.Build.VERSION.SDK_INT >= 31) {
                    view.updateAppWidgetSize(Bundle(), listOf(SizeF(width.toFloat(), height.toFloat())))
                } else {
                    @Suppress("DEPRECATION")
                    view.updateAppWidgetSize(null, width, height, width, height)
                }
            }
        }
    }

    private fun sizeKey(id: Int) = "dashboard_widget_height_$id"

    private companion object {
        const val HOST_ID = 157
        const val BIND = 61
        const val CONFIGURE = 62
    }
}
