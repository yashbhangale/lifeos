package com.lifeos.launcher

import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

internal class Dashboard(
    private val activity: ComponentActivity,
    state: Bundle?,
    private val redraw: () -> Unit,
    private val googleScreen: (String) -> Unit,
    private val openHealth: (HealthPane) -> Unit
) {
    private enum class Section(val label: String) { TODAY("Today"), HEALTH("Health"), DEVICE("Device"), WIDGETS("Widgets") }
    private data class Reading(val headline: String, val detail: List<String> = emptyList())
    private val preferences = activity.store()
    private val widgets = DashboardWidgets(activity, state) { id ->
        section = Section.WIDGETS
        saveLayout(layout() + "widget:$id")
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val auth by lazy { Identity.getAuthorizationClient(activity) }
    private val bodies = mutableMapOf<String, LinearLayout>()
    private val data = mutableMapOf<String, Reading>()
    private val inFlight = mutableSetOf<String>()
    private val refreshed = mutableMapOf<String, Long>()
    private var active = false
    private var visible = false
    private var disposed = false
    private var section = state?.getString("dashboard_section")?.let(Section::valueOf) ?: Section.TODAY
    private var heroAnimated = false

    fun saveState(out: Bundle) {
        out.putString("dashboard_section", section.name)
        widgets.save(out)
    }

    fun foreground() {
        active = true
        if (visible) refresh(forceDevice = true)
    }

    fun background() {
        active = false
        widgets.stop()
        for (key in DEVICE_CARDS) {
            data.remove(key)
            refreshed.remove(key)
        }
    }

    fun close() {
        disposed = true
        scope.cancel()
        widgets.stop()
    }

    fun hide() {
        visible = false
        widgets.stop()
        bodies.clear()
    }

    fun refreshAfterGoogle() {
        refreshed.keys.removeAll(GOOGLE_CARDS)
        if (active && visible) refresh()
    }

    fun handleResult(request: Int, result: Int) = widgets.result(request, result)

    fun render(parent: LinearLayout, shortcuts: () -> Unit) {
        visible = true
        bodies.clear()
        val header = activity.layoutInflater.inflate(R.layout.dashboard_header, parent, false)
        parent.addView(header)
        header.findViewById<TextView>(R.id.dashboard_date).text =
            LocalDate.now().format(DateTimeFormatter.ofPattern("EEE, d MMM"))
        header.findViewById<View>(R.id.hud_clock_panel).visibility = if (section == Section.TODAY) View.VISIBLE else View.GONE
        header.findViewById<LinearLayout>(R.id.dashboard_sections)
            .hudSegments(Section.entries.map(Section::label), section.ordinal) {
                section = Section.entries[it]
                redraw()
                (parent.parent as? View)?.scrollTo(0, 0)
                parent.revealHud()
            }
        val keys = layout().filter { sectionFor(it) == section }
        when (section) {
            Section.TODAY -> {
                header.findViewById<BatteryDial>(R.id.dashboard_battery).read(!heroAnimated)
                heroAnimated = true
                shortcuts()
                parent.hudSection("TODAY")
                agenda(parent, keys)
            }
            Section.HEALTH -> {
                parent.hudSection("HEALTH CONNECT")
                keys.forEach { addTile(parent, it) }
                parent.hudGrid(listOf(
                    HudItem("Activity", "Distance, calories, workouts") { openHealth(HealthPane.ACTIVITY) },
                    HudItem("Heart", "Pulse, HRV, blood oxygen") { openHealth(HealthPane.HEART) },
                    HudItem("Sleep", "Sessions and stages") { openHealth(HealthPane.SLEEP) },
                    HudItem("Overview", "Daily summary") { openHealth(HealthPane.OVERVIEW) }
                ))
            }
            Section.DEVICE -> {
                parent.hudSection("PHONE ACTIVITY")
                keys.forEach { addTile(parent, it) }
                parent.hudGrid(listOf(
                    HudItem("Usage access", "Manage screen time access") { open("Screen time") },
                    HudItem("Android settings", null) { activity.startActivity(Intent(Settings.ACTION_SETTINGS)) }
                ))
            }
            Section.WIDGETS -> {
                parent.hudSection("HOME WIDGETS")
                parent.action("Add Android widget") { widgets.pick() }
                keys.forEach { addTile(parent, it) }
            }
        }
        if (keys.isEmpty() && section == Section.TODAY) {
            parent.action("Choose dashboard cards") { chooseVisible() }
        }
        if (active) refresh()
    }

    private fun agenda(parent: LinearLayout, keys: List<String>) {
        val pairStart = keys.indexOfFirst { it == "Calendar" || it == "Tasks" }
        val hasPair = pairStart >= 0 && keys.getOrNull(pairStart + 1) in setOf("Calendar", "Tasks") &&
            activity.resources.configuration.fontScale < 1.4f
        keys.forEachIndexed { index, key ->
            if (hasPair && index == pairStart + 1) return@forEachIndexed
            if (hasPair && index == pairStart) {
                val row = LinearLayout(activity).apply { isBaselineAligned = false }
                parent.addView(row, LinearLayout.LayoutParams(-1, -2))
                for (offset in 0..1) {
                    addTile(row, keys[index + offset], LinearLayout.LayoutParams(0, -1, 1f).apply {
                        if (offset == 0) marginEnd = activity.dp(7)
                        bottomMargin = activity.dp(7)
                    })
                }
            } else addTile(parent, key)
        }
    }

    private fun sectionFor(key: String): Section = when (key) {
        "Calendar", "Tasks", "Gmail" -> Section.TODAY
        "Health" -> Section.HEALTH
        "Screen time" -> Section.DEVICE
        else -> Section.WIDGETS
    }

    private fun addTile(parent: LinearLayout, key: String, params: LinearLayout.LayoutParams? = null) {
        val tile = activity.layoutInflater.inflate(R.layout.dashboard_tile, parent, false)
        if (params == null) parent.addView(tile) else parent.addView(tile, params)
        val title = tile.findViewById<Button>(R.id.tile_title)
        title.text = title(key)
        title.setOnClickListener { open(key) }
        val editListener = View.OnLongClickListener { editCard(key); true }
        title.setOnLongClickListener(editListener)
        tile.setOnLongClickListener(editListener)
        val body = tile.findViewById<LinearLayout>(R.id.tile_body)
        val widget = widgetId(key)
        if (widget == null) {
            bodies[key] = body
            fill(key)
        } else widgets.place(widget, body)
    }

    private fun fill(key: String) {
        val body = bodies[key] ?: return
        body.removeAllViews()
        val reading = data[key] ?: when (key) {
            "Calendar", "Tasks", "Gmail" ->
                Reading(if (connected(key)) "Loading…" else "Connect Google")
            "Health", "Screen time" -> Reading("Loading…")
            "Keep" -> Reading("Open Google Keep or add its notes widget.")
            "Codex" -> Reading("Open Codex in ChatGPT or add an available widget.")
            else -> Reading("")
        }
        body.label(reading.headline, 18f).apply {
            setTextColor(activity.getColor(R.color.text))
            setPadding(0, activity.dp(1), 0, activity.dp(3))
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            setOnClickListener { open(key) }
            setOnLongClickListener { editCard(key); true }
        }
        reading.detail.take(if (key == "Calendar" || key == "Tasks") 2 else 3).forEach { detail ->
            body.label(detail, 13f).apply {
                maxLines = if (key == "Calendar" || key == "Tasks") 1 else 2
                ellipsize = TextUtils.TruncateAt.END
                setPadding(0, activity.dp(2), 0, activity.dp(2))
                setOnClickListener { open(key) }
                setOnLongClickListener { editCard(key); true }
            }
        }
        when (key) {
            "Keep" -> body.action("Add Keep widget") { widgets.pick(KEEP_PACKAGE) }
            "Codex" -> body.action("Add ChatGPT widget") { widgets.pick(CHATGPT_PACKAGE) }
        }
    }

    private fun open(key: String) {
        when (key) {
            in GOOGLE_CARDS -> googleScreen(key)
            "Health" -> openHealth(HealthPane.OVERVIEW)
            "Screen time" -> {
                runCatching {
                    activity.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
                }.onFailure { activity.message("Usage access settings are unavailable.") }
            }
            "Keep" -> openApp(KEEP_PACKAGE, "https://keep.google.com/")
            "Codex" -> openApp(CHATGPT_PACKAGE, "https://chatgpt.com/codex")
            else -> editCard(key)
        }
    }

    private fun openApp(packageName: String, fallback: String) {
        val intent = activity.packageManager.getLaunchIntentForPackage(packageName)
        if (intent == null) activity.openHttps(fallback)
        else runCatching { activity.startActivity(intent) }.onFailure { activity.openHttps(fallback) }
    }

    fun edit() {
        val actions = listOf("Choose visible cards", "Add Android widget", "Reorder or resize", "Refresh dashboard")
        activity.choose("Edit Home", actions) { index ->
            when (index) {
                0 -> chooseVisible()
                1 -> widgets.pick()
                2 -> {
                    val keys = layout()
                    if (keys.isEmpty()) activity.message("Add a card or widget first.")
                    else activity.choose("Edit card or widget", keys.map(::title)) { editCard(keys[it]) }
                }
                3 -> {
                    refreshed.clear()
                    refresh(forceDevice = true)
                }
            }
        }
    }

    private fun chooseVisible() {
        val current = layout()
        val shown = CARDS.map { it in current }.toBooleanArray()
        android.app.AlertDialog.Builder(activity).setTitle("Visible cards")
            .setMultiChoiceItems(CARDS.toTypedArray(), shown) { _, index, selected -> shown[index] = selected }
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Save") { _, _ ->
                val selected = CARDS.filterIndexed { index, _ -> shown[index] }
                saveLayout(current.filter { widgetId(it) != null || it in selected } + selected.filterNot { it in current })
            }.show()
    }

    private fun editCard(key: String) {
        val current = layout().toMutableList()
        val index = current.indexOf(key)
        if (index < 0) return
        val neighbors = current.indices.filter { sectionFor(current[it]) == sectionFor(key) }
        val position = neighbors.indexOf(index)
        val id = widgetId(key)
        val actions = buildList {
            if (position > 0) add("Move earlier" to { java.util.Collections.swap(current, index, neighbors[position - 1]); saveLayout(current) })
            if (position < neighbors.lastIndex) add("Move later" to { java.util.Collections.swap(current, index, neighbors[position + 1]); saveLayout(current) })
            if (id == null) add("Hide card" to { current.removeAt(index); saveLayout(current) })
            else {
                add("Resize widget" to { widgets.resize(id, redraw) })
                add("Remove widget" to { widgets.remove(id); current.removeAt(index); saveLayout(current) })
            }
        }
        activity.choose(title(key), actions.map { it.first }) { actions[it].second.invoke() }
    }

    private fun layout(): List<String> =
        preferences.getString("dashboard_layout", null)?.lineSequence()
            ?.filter { it in CARDS || widgetId(it) != null }?.distinct()?.toList() ?: CARDS

    private fun saveLayout(keys: List<String>) {
        preferences.edit().putString("dashboard_layout", keys.joinToString("\n")).apply()
        redraw()
    }

    private fun title(key: String) = widgetId(key)?.let(widgets::title) ?: when (key) {
        "Calendar" -> "Calendar"
        "Keep" -> "Google Keep"
        else -> key
    }

    private fun widgetId(key: String) = if (key.startsWith("widget:")) key.substringAfter(':').toIntOrNull() else null
    private fun connected(key: String) = preferences.getBoolean("dashboard_google_$key", false)

    private fun refresh(forceDevice: Boolean = false) {
        if (!active || !visible) return
        if (section == Section.WIDGETS && layout().any { widgetId(it) != null }) widgets.start() else widgets.stop()
        if (forceDevice) {
            refreshed.remove("Health")
            refreshed.remove("Screen time")
        }
        for (key in bodies.keys) {
            if (key in GOOGLE_CARDS) {
                if (connected(key) && due(key)) loadGoogle(key)
            } else if (key in DEVICE_CARDS && due(key)) {
                if (key == "Health") launchReading(key) {
                    val rows = HealthData.home(activity)
                    Reading(rows.first(), rows.drop(1))
                }
                else launchReading(key) {
                    val rows = PhoneUsage.read(activity)
                    Reading(rows.first(), rows.drop(1))
                }
            }
        }
    }

    private fun due(key: String): Boolean = key !in inFlight &&
        (refreshed[key]?.let { SystemClock.elapsedRealtime() - it >= REFRESH_INTERVAL_MS } ?: true)

    private fun loadGoogle(key: String) {
        inFlight.add(key)
        val request = AuthorizationRequest.builder().setRequestedScopes(googleScopes(key).map(::Scope)).build()
        auth.authorize(request).addOnSuccessListener { result ->
            if (disposed) return@addOnSuccessListener
            val token = result.accessToken
            if (result.hasResolution() || token.isNullOrBlank() || !result.grantedScopes.containsAll(googleDataScopes(key))) {
                complete(key, Reading("Tap to reconnect Google."))
            } else if (active && visible && key in bodies) {
                launchReading(key) { googleReading(key, GoogleApi(token)) }
            } else {
                inFlight.remove(key)
            }
        }.addOnFailureListener {
            if (!disposed) complete(key, Reading("Google access needs attention. Tap to open."))
        }
    }

    private fun launchReading(key: String, read: suspend () -> Reading) {
        inFlight.add(key)
        scope.launch {
            val reading = try {
                withTimeout(60_000) { withContext(Dispatchers.IO) { read() } }
            } catch (cancelled: kotlinx.coroutines.TimeoutCancellationException) {
                Reading("This card took too long to load. Refresh to try again.")
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (failure: GoogleApi.Error) {
                when (failure.status) {
                    401 -> Reading("Tap to reconnect Google.")
                    403 -> Reading("Google denied access. Tap to check this service.")
                    else -> Reading("Google is temporarily unavailable. Tap to open.")
                }
            } catch (_: Exception) {
                Reading("Could not load this card. Tap to open.")
            }
            complete(key, reading)
        }
    }

    private fun complete(key: String, reading: Reading) {
        inFlight.remove(key)
        if (!active && key in DEVICE_CARDS) return
        data[key] = reading
        refreshed[key] = SystemClock.elapsedRealtime()
        if (visible && active) fill(key)
    }

    private fun googleReading(key: String, client: GoogleApi): Reading {
        val user = client.identity().getString("sub")
        fun preference(name: String) = preferences.getString("google_${user}_$name", null)
        val zone = runCatching { ZoneId.of(preferences.getString("zone", "Asia/Kolkata")) }
            .getOrDefault(ZoneId.systemDefault())
        val today = LocalDate.now(zone)
        return when (key) {
            "Calendar" -> {
                val events = client.events(preference("calendar") ?: "primary", today, zone)
                val dateFormat = DateTimeFormatter.ofPattern("HH:mm")
                val lines = events.take(4).map { event ->
                    val start = event.optJSONObject("start")
                    val time = if (start?.has("date") == true) "All day" else runCatching {
                        OffsetDateTime.parse(start?.getString("dateTime")).atZoneSameInstant(zone).format(dateFormat)
                    }.getOrDefault("Event")
                    "$time   ${event.optString("summary", "Untitled event")}"
                }
                Reading(count(events.size, "event", "events") + " today", lines)
            }
            "Tasks" -> {
                val tasks = client.tasks(preference("task_list") ?: "@default")
                    .filter { it.optString("status") != "completed" }
                    .sortedBy { it.optString("due").ifBlank { "9999" } }
                val lines = tasks.take(4).map { task ->
                    val due = task.optString("due").take(10)
                    val label = when {
                        due == today.toString() -> " · Today"
                        due.isNotBlank() && due < today.toString() -> " · Overdue"
                        due.isNotBlank() -> " · $due"
                        else -> ""
                    }
                    task.optString("title", "Untitled task") + label
                }
                Reading(count(tasks.size, "open task", "open tasks"), lines)
            }
            else -> {
                val important = client.inbox(true, 2)
                val recent = client.inbox(false, 3)
                fun line(mail: MailPreview) = "${mail.sender} · ${mail.subject}"
                Reading("Recent and important mail", buildList {
                    if (important.isEmpty() && recent.isEmpty()) add("Your inbox is empty.")
                    if (important.isNotEmpty()) {
                        important.take(1).mapTo(this) { "Important · ${line(it)}" }
                    }
                    val remaining = recent.filter { mail -> important.none { it.thread == mail.thread } }
                    if (remaining.isNotEmpty()) {
                        remaining.take(2).mapTo(this, ::line)
                    }
                })
            }
        }
    }

    private fun count(value: Int, singular: String, plural: String) =
        if (value == 1) "1 $singular" else "$value $plural"

    private companion object {
        const val KEEP_PACKAGE = "com.google.android.keep"
        const val CHATGPT_PACKAGE = "com.openai.chatgpt"
        const val REFRESH_INTERVAL_MS = 120_000L
        val GOOGLE_CARDS = setOf("Calendar", "Tasks", "Gmail")
        val DEVICE_CARDS = setOf("Health", "Screen time")
        val CARDS = listOf("Calendar", "Tasks", "Health", "Screen time", "Gmail", "Keep", "Codex")
    }
}
