package com.lifeos.launcher

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.Process
import java.time.Duration
import java.time.LocalDate
import java.time.ZoneId

class HealthPrivacyActivity : PanelActivity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        panel("Health Connect privacy")
        content.label("LifeOS reads the activity, heart, oxygen, and sleep data you choose to share. It displays read-only summaries and timelines in the launcher.")
        content.label("Health Connect summaries stay in memory on your device. Manual health logs are saved privately on this device.")
        content.label("Manage or revoke access at any time in Android’s Health Connect settings.")
    }
}

internal object PhoneUsage {
    private fun allowed(context: Context): Boolean {
        val ops = context.getSystemService(AppOpsManager::class.java)
        @Suppress("DEPRECATION")
        val result = if (Build.VERSION.SDK_INT >= 29) ops.unsafeCheckOpNoThrow(
            AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName
        ) else ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
        return result == AppOpsManager.MODE_ALLOWED
    }

    fun read(context: Context): List<String> {
        if (!allowed(context)) return listOf("Allow Usage access to see today’s screen time.")
        val manager = context.getSystemService(UsageStatsManager::class.java)
        val start = LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        val now = System.currentTimeMillis()
        val usage = linkedMapOf<String, Long>()
        val foreground = mutableMapOf<String, Long>()
        val activities = mutableMapOf<String, MutableSet<String>>()
        var screenSince: Long? = null
        var screenTime = 0L
        var hasScreenEvents = false
        val events = manager.queryEvents(start - Duration.ofDays(1).toMillis(), now)
            ?: return listOf("Usage data is unavailable while the phone is locked.")
        val event = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            val time = event.timeStamp
            when (event.eventType) {
                UsageEvents.Event.SCREEN_INTERACTIVE -> {
                    hasScreenEvents = true
                    if (screenSince == null) screenSince = time
                }
                UsageEvents.Event.SCREEN_NON_INTERACTIVE -> {
                    hasScreenEvents = true
                    screenSince?.let { screenTime += overlap(it, time, start) }
                    screenSince = null
                }
                UsageEvents.Event.ACTIVITY_RESUMED -> {
                    val active = activities.getOrPut(event.packageName) { mutableSetOf() }
                    if (active.isEmpty()) foreground[event.packageName] = time
                    active.add(event.className.orEmpty())
                }
                UsageEvents.Event.ACTIVITY_PAUSED, UsageEvents.Event.ACTIVITY_STOPPED -> {
                    val active = activities[event.packageName]
                    if (active?.remove(event.className.orEmpty()) == true && active.isEmpty()) {
                        activities.remove(event.packageName)
                        foreground.remove(event.packageName)?.let {
                            val elapsed = overlap(it, time, start)
                            if (elapsed > 0) usage.merge(event.packageName, elapsed, Long::plus)
                        }
                    }
                }
            }
        }
        screenSince?.let { screenTime += overlap(it, now, start) }
        foreground.forEach { (name, since) ->
            val time = overlap(since, now, start)
            if (time > 0) usage.merge(name, time, Long::plus)
        }
        return buildList {
            if (hasScreenEvents) add("${durationLabel(Duration.ofMillis(screenTime))} screen on today")
            else add("Screen time is unavailable on this phone.")
            usage.entries.asSequence().filter { it.key != context.packageName && it.value >= 60_000 }
                .sortedByDescending { it.value }
                .mapNotNull { (name, time) ->
                    val label = runCatching {
                        val info = context.packageManager.getApplicationInfo(name, 0)
                        if (context.packageManager.getLaunchIntentForPackage(name) == null) null
                        else info.loadLabel(context.packageManager).toString()
                    }.getOrNull()
                    label?.let { "$it · ${durationLabel(Duration.ofMillis(time))}" }
                }.take(3).forEach(::add)
        }
    }

    private fun overlap(from: Long, to: Long, start: Long) = (to - maxOf(from, start)).coerceAtLeast(0)
}

internal fun durationLabel(duration: Duration): String {
    val minutes = duration.toMinutes().coerceAtLeast(0)
    return if (minutes >= 60) "${minutes / 60}h ${minutes % 60}m" else "${minutes}m"
}
