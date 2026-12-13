package com.lifeos.launcher

import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.widget.LinearLayout
import android.widget.TextView
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors

class GoogleActivity : PanelActivity() {
    private val executor = Executors.newSingleThreadExecutor()
    private val preferences by lazy { store() }
    private val auth by lazy { Identity.getAuthorizationClient(this) }
    private lateinit var area: String
    private lateinit var tools: LinearLayout
    private lateinit var rows: LinearLayout
    private lateinit var status: TextView
    private var running = false
    private var closed = false
    private var pendingConsent = false
    private var accessToken: String? = null
    private var api: GoogleApi? = null
    private var accountId = ""
    private var accountEmail = ""
    private var day = LocalDate.now()
    private val zone: ZoneId get() = runCatching {
        ZoneId.of(preferences.getString("zone", "Asia/Kolkata"))
    }.getOrDefault(ZoneId.systemDefault())

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        area = intent.getStringExtra("section")?.takeIf { it in SECTIONS } ?: "Google access"
        panel(area)
        day = state?.getString("day")?.let(LocalDate::parse) ?: LocalDate.now(zone)
        pendingConsent = state?.getBoolean("pending_consent") == true
        if (area == "Google access") {
            accessSettings()
        } else {
            tools = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            rows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            content.addView(tools)
            status = content.label(if (pendingConsent) "Waiting for Google…" else "")
            content.addView(rows)
            if (!pendingConsent) authorize(allowPrompt = false)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("pending_consent", pendingConsent)
        outState.putString("day", day.toString())
        super.onSaveInstanceState(outState)
    }

    private fun accessSettings() {
        content.label("LifeOS requests Calendar, Tasks, Docs, or Drive access when you open that section.")
        SECTIONS.filter { it != "Google access" }.forEach { name ->
            content.action(name) { startActivity(Intent(this, GoogleActivity::class.java).putExtra("section", name)) }
        }
        content.action("Manage Google access") { openHttps("https://myaccount.google.com/connections") }
        content.action("Calendar and journal time zone") {
            form("Time zone", listOf(Field("IANA time zone", zone.id))) { (value) ->
                if (runCatching { ZoneId.of(value) }.isFailure) {
                    message("Use a time zone such as Asia/Kolkata.")
                    false
                } else {
                    preferences.edit().putString("zone", value).apply()
                    message("Time zone saved.")
                    true
                }
            }
        }
    }

    private fun authorize(allowPrompt: Boolean) {
        if (running || pendingConsent) return
        running = true
        tools.removeAllViews()
        status.text = "Connecting to Google…"
        val request = AuthorizationRequest.builder().setRequestedScopes(googleScopes(area).map(::Scope)).build()
        auth.authorize(request)
            .addOnSuccessListener { result ->
                if (closed) return@addOnSuccessListener
                running = false
                val resolution = result.pendingIntent
                if (resolution == null) connected(result)
                else if (allowPrompt) {
                    pendingConsent = true
                    runCatching {
                        startIntentSenderForResult(resolution.intentSender, CONSENT, null, 0, 0, 0)
                    }.onFailure { showConnect("Could not open Google consent.") }
                } else showConnect("Connect your Google account to open ${area.lowercase()}.")
            }
            .addOnFailureListener {
                if (!closed) showConnect("Google access failed. Check Play services and the app’s Android OAuth registration.")
            }
    }

    @Deprecated("Uses platform activity results on Android 8 and newer")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != CONSENT) return
        pendingConsent = false
        runCatching { auth.getAuthorizationResultFromIntent(data) }
            .onSuccess { if (it.accessToken != null) connected(it) else showConnect("Google access was cancelled.") }
            .onFailure { error ->
                val code = (error as? com.google.android.gms.common.api.ApiException)?.statusCode
                showConnect(if (code == null && resultCode != RESULT_OK || code == 16 || code == 12501)
                    "Google access was cancelled." else "Google access could not be completed${code?.let { " (code $it)" }.orEmpty()}.")
            }
    }

    private fun connected(result: AuthorizationResult) {
        val token = result.accessToken
        if (token.isNullOrBlank()) {
            showConnect("Google did not return an access token.")
            return
        }
        val permissions = result.grantedScopes.toSet()
        if (googleDataScopes(area).any { it !in permissions }) {
            showConnect("Grant the requested permissions to use this section.")
            return
        }
        accessToken = token
        val client = GoogleApi(token)
        request("Opening $area…", { client.identity() }) { identity ->
            accountId = identity.getString("sub")
            accountEmail = identity.optString("email")
            api = client
            preferences.edit().putBoolean("dashboard_google_$area", true).apply()
            render()
        }
    }

    private fun showConnect(reason: String) {
        running = false
        pendingConsent = false
        api = null
        accessToken = null
        tools.removeAllViews()
        rows.removeAllViews()
        status.text = reason
        tools.action("Connect Google") { authorize(allowPrompt = true) }
        tools.action("Open on the web") { openHttps(webUrl()) }
    }

    private fun webUrl() = when (area) {
        "Calendar" -> "https://calendar.google.com/"
        "Tasks" -> "https://tasks.google.com/"
        "Journal" -> "https://docs.google.com/"
        "Gmail" -> "https://mail.google.com/"
        else -> "https://drive.google.com/"
    }

    private fun render() {
        val client = api ?: return
        if (running) return
        tools.removeAllViews()
        rows.removeAllViews()
        when (area) {
            "Calendar" -> calendar(client)
            "Tasks" -> tasks(client)
            "Journal" -> journal(client)
            "Notes" -> notes(client)
            "Gmail" -> inbox(client)
        }
        tools.action("Refresh") { render() }
    }

    private fun <T> request(label: String, work: () -> T, done: (T) -> Unit) {
        if (running || closed) return
        running = true
        status.text = label
        executor.execute {
            val result = runCatching(work)
            runOnUiThread {
                if (closed) return@runOnUiThread
                running = false
                result.fold(onSuccess = { value ->
                    status.text = accountEmail
                    runCatching { done(value) }.onFailure { status.text = it.message ?: "Could not display data." }
                }, onFailure = { failure ->
                    if (failure is GoogleApi.Error && failure.status == 401) {
                        accessToken?.let { token ->
                            auth.clearToken(ClearTokenRequest.builder().setToken(token).build())
                        }
                        showConnect("Your Google session expired. Connect again to continue.")
                    } else if (api == null) {
                        showConnect(failure.message ?: "Could not open Google access.")
                    } else {
                        status.text = failure.message ?: "Google request failed."
                    }
                })
            }
        }
    }

    private fun pref(name: String) = preferences.getString("google_${accountId}_$name", null)
    private fun remember(name: String, value: String?) =
        preferences.edit().putString("google_${accountId}_$name", value).apply()

    private fun inbox(client: GoogleApi) {
        tools.action("Open Gmail") { openHttps(webUrl()) }
        request("Loading inbox headers…", { client.inbox(true, 4) to client.inbox(false, 6) }) { (important, recent) ->
            for ((label, messages) in listOf("Important inbox" to important, "Recent inbox" to recent)) {
                rows.label(label, 22f, true)
                if (messages.isEmpty()) rows.label("No messages.")
                messages.forEach { mail ->
                    rows.action("${mail.subject}\n${mail.sender}") {
                        openHttps("https://mail.google.com/mail/?authuser=${path(accountEmail)}#all/${path(mail.thread)}")
                    }
                }
            }
        }
    }

    private fun calendar(client: GoogleApi) {
        val calendar = pref("calendar") ?: "primary"
        tools.label(day.format(DateTimeFormatter.ofPattern("EEE, d MMM yyyy")), 22f, true)
        tools.action("Previous day") { day = day.minusDays(1); render() }
        tools.action("Next day") { day = day.plusDays(1); render() }
        tools.action("Choose calendar") {
            request("Loading calendars…", client::calendars) { available ->
                val calendars = available.ifEmpty { listOf(obj("id" to "primary", "summary" to "Primary")) }
                choose("Calendar", calendars.map { it.optString("summary", "Calendar") }) {
                    remember("calendar", calendars[it].getString("id"))
                    render()
                }
            }
        }
        tools.action("New event") { eventForm(client, calendar, null) }
        request("Loading events…", { client.events(calendar, day, zone) }) { events ->
            if (events.isEmpty()) rows.label("No events on this day.")
            events.forEach { event ->
                val name = event.optString("summary", "Untitled event")
                val whenText = event.optJSONObject("start")?.let { start ->
                    if (start.has("date")) "All day" else runCatching {
                        OffsetDateTime.parse(start.getString("dateTime")).atZoneSameInstant(zone)
                            .format(DateTimeFormatter.ofPattern("HH:mm"))
                    }.getOrDefault("")
                }.orEmpty()
                rows.action("$whenText  $name".trim()) {
                    AlertDialog.Builder(this).setTitle(name)
                        .setMessage(event.optString("description").ifBlank { whenText })
                        .setNeutralButton("Edit") { _, _ -> eventForm(client, calendar, event) }
                        .setPositiveButton("Open Calendar") { _, _ ->
                            openHttps(event.optString("htmlLink").ifBlank(::webUrl))
                        }.setNegativeButton("Close", null).show()
                }
            }
        }
    }

    private fun eventForm(client: GoogleApi, calendar: String, event: JSONObject?) {
        if (running) return
        val id = event?.getString("id")
        val timeFormat = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm")
            .withResolverStyle(java.time.format.ResolverStyle.STRICT)
        fun original(key: String): String? {
            val time = event?.optJSONObject(key) ?: return null
            return if (time.has("date")) time.getString("date") else
                OffsetDateTime.parse(time.getString("dateTime")).atZoneSameInstant(zone).format(timeFormat)
        }
        val startValue = original("start") ?: "$day 09:00"
        val endValue = original("end") ?: "$day 10:00"
        if (id != null) choose("Event actions", listOf("Edit event", "Delete event")) { choice ->
            if (choice == 0) editEvent(client, calendar, event, startValue, endValue, timeFormat)
            else confirm("Delete this event?", "Delete") {
                request("Deleting event…", { client.saveEvent(calendar, id, null) }) { render() }
            }
        } else editEvent(client, calendar, null, startValue, endValue, timeFormat)
    }

    private fun editEvent(client: GoogleApi, calendar: String, event: JSONObject?, start: String, end: String,
                          format: DateTimeFormatter) {
        form("Event", listOf(Field("Title", event?.optString("summary").orEmpty()),
            Field("Description", event?.optString("description").orEmpty(), true),
            Field("Start · YYYY-MM-DD HH:mm or date", start), Field("End · exclusive for all-day events", end))) {
            (title, description, begins, finishes) ->
            val time = runCatching {
                if (begins.length == 10 && finishes.length == 10) {
                    require(LocalDate.parse(finishes) > LocalDate.parse(begins))
                    obj("start" to obj("date" to begins), "end" to obj("date" to finishes))
                } else {
                    val startTime = LocalDateTime.parse(begins, format).atZone(zone)
                    val endTime = LocalDateTime.parse(finishes, format).atZone(zone)
                    require(endTime.isAfter(startTime))
                    obj("start" to obj("dateTime" to startTime.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME)),
                        "end" to obj("dateTime" to endTime.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME)))
                }
            }.getOrNull()
            if (title.isBlank() || time == null) {
                message("Enter a title and an end date or time after the start.")
                false
            } else {
                val payload = if (event != null && begins == start && finishes == end) JSONObject() else time
                payload.put("summary", title).put("description", description)
                request("Saving event…", { client.saveEvent(calendar, event?.getString("id"), payload) }) { render() }
                true
            }
        }
    }

    private fun tasks(client: GoogleApi) {
        val list = pref("task_list") ?: "@default"
        tools.action("Choose task list") {
            request("Loading task lists…", client::taskLists) { choices ->
                if (choices.isEmpty()) message("No task lists found.")
                else choose("Task list", choices.map { it.optString("title", "Tasks") }) {
                    remember("task_list", choices[it].getString("id"))
                    remember("task_list_name", choices[it].optString("title"))
                    render()
                }
            }
        }
        tools.action("New task") { taskForm(client, list) }
        request("Loading tasks…", { client.tasks(list) }) { tasks ->
            rows.label(pref("task_list_name") ?: "Default task list", 22f, true)
            if (tasks.isEmpty()) rows.label("No tasks in this list.")
            tasks.forEach { task ->
                val completed = task.optString("status") == "completed"
                val id = task.getString("id")
                val title = task.optString("title", "Untitled task")
                val prefix = (if (task.has("parent")) "    " else "") + if (completed) "✓ " else "○ "
                val due = task.optString("due").take(10)
                rows.action(prefix + title + if (due.isBlank()) "" else "\n$due") {
                    val actions = listOf(if (completed) "Mark incomplete" else "Complete", "Edit", "Add subtask", "Delete")
                    choose(title, actions) { choice ->
                        when (choice) {
                            0 -> request("Updating task…", {
                                client.saveTask(list, id, obj("status" to if (completed) "needsAction" else "completed"))
                            }) { render() }
                            1 -> taskForm(client, list, task)
                            2 -> taskForm(client, list, parent = id)
                            3 -> confirm("Delete this task?", "Delete") {
                                request("Deleting task…", { client.saveTask(list, id, null) }) { render() }
                            }
                        }
                    }
                }
            }
        }
    }

    private fun taskForm(client: GoogleApi, list: String, task: JSONObject? = null, parent: String? = null) {
        if (running) return
        form(if (parent == null) "Task" else "Subtask", listOf(Field("Title", task?.optString("title").orEmpty()),
            Field("Notes", task?.optString("notes").orEmpty(), true),
            Field("Due date · YYYY-MM-DD", task?.optString("due")?.take(10).orEmpty()))) { (title, notes, due) ->
            val date = if (due.isBlank()) null else runCatching { LocalDate.parse(due) }.getOrNull()
            if (title.isBlank() || due.isNotBlank() && date == null) {
                message("Enter a title and a valid due date if needed.")
                false
            } else {
                request("Saving task…", {
                    client.saveTask(list, task?.getString("id"),
                        obj("title" to title, "notes" to notes, "due" to date?.let { "${it}T00:00:00.000Z" }), parent)
                }) { render() }
                true
            }
        }
    }

    private fun journal(client: GoogleApi) {
        val id = pref("journal")
        sourceActions("journal", id, GoogleApi.JOURNAL_NAME, GoogleApi.DOCUMENT,
            validate = { client.journal(it) }, create = client::createJournal)
        if (id == null) {
            rows.label("Link the journal from Flutter or create a Google Doc.")
            return
        }
        tools.action("Append entry") {
            if (!running) form("Journal entry", listOf(Field("Heading", LocalDate.now(zone).toString()),
                Field("Entry", multiline = true)), "Append") { (heading, body) ->
                if (heading.isBlank() || body.isBlank()) {
                    message("Enter a heading and an entry.")
                    false
                } else {
                    request("Appending entry…", { client.appendJournal(id, heading, body) }) { render() }
                    true
                }
            }
        }
        tools.action("Open in Google Docs") { openHttps("https://docs.google.com/document/d/${path(id)}/edit") }
        request("Loading journal…", { client.journal(id) }) { document ->
            rows.label(document.optString("title", "Journal"), 22f, true)
            val text = documentText(document.optJSONObject("body")?.optJSONArray("content")).trim()
            rows.label(text.ifBlank { "Your journal is empty." }).setTextIsSelectable(true)
        }
    }

    private fun notes(client: GoogleApi) {
        val folder = pref("notes")
        sourceActions("notes", folder, GoogleApi.NOTES_NAME, GoogleApi.FOLDER,
            validate = { client.folder(it) }, create = client::createNotesFolder)
        if (folder == null) {
            rows.label("Link a Drive notes folder or create one here.")
            return
        }
        tools.action("New note") { noteForm(client, folder, null, "", "") }
        tools.action("Open folder in Drive") { openHttps("https://drive.google.com/drive/folders/${path(folder)}") }
        request("Loading notes…", { client.notes(folder) }) { notes ->
            if (notes.isEmpty()) rows.label("No accessible notes in this folder.")
            notes.forEach { note ->
                val title = note.optString("name", "Untitled note")
                val id = note.getString("id")
                rows.action(title) {
                    request("Opening note…", { client.readNote(id) }) { body ->
                        choose(title, listOf("Edit plain text", "Open in Google Docs", "Move to Drive trash")) {
                            when (it) {
                                0 -> noteForm(client, folder, id, title, body)
                                1 -> openHttps("https://docs.google.com/document/d/${path(id)}/edit")
                                2 -> confirm("Move this note to Drive trash?", "Move to trash") {
                                    request("Moving note to trash…", { client.trashNote(id) }) { render() }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private fun noteForm(client: GoogleApi, folder: String, id: String?, title: String, body: String) {
        if (running) return
        form(if (id == null) "New note" else "Edit plain text",
            listOf(Field("Title", title), Field("Text · [ ] or [x] for checklist lines", body, true))) {
            (name, text) ->
            if (name.isBlank() && text.isBlank() || name.length > 1000 || text.length > 20_000) {
                message("Enter a title or text. Limits are 1,000 and 20,000 characters.")
                false
            } else {
                val filename = name.ifBlank { text.lineSequence().first().take(80) }
                request("Saving note…", { client.saveNote(folder, id, filename, text) }) { render() }
                true
            }
        }
    }

    private fun sourceActions(key: String, current: String?, name: String, mime: String,
                              validate: (String) -> Unit, create: () -> String) {
        val client = api ?: return
        tools.action(if (current == null) "Use an existing $key source" else "Change $key source") {
            choose("Google source", listOf("Find accessible sources", "Enter a Google link or ID")) {
                if (it == 0) request("Finding sources…", { client.findFiles(name, mime) }) { files ->
                    if (files.isEmpty()) message("No matching source is visible to LifeOS.")
                    else choose("Select source", files.map { file ->
                        "${file.getString("name")} · ${file.optString("modifiedTime").take(10)}"
                    }) { choice ->
                        remember(key, files[choice].getString("id"))
                        render()
                    }
                } else if (!running) form("Google source", listOf(Field("Google link or ID", current.orEmpty()))) { values ->
                    val raw = values.first()
                    val id = Regex("/(?:d|folders)/([A-Za-z0-9_-]+)").find(raw)?.groupValues?.get(1) ?: raw
                    if (!id.matches(Regex("[A-Za-z0-9_-]+"))) {
                        message("Enter a Google link or file ID.")
                        false
                    } else {
                        request("Checking source…", { validate(id) }) {
                            remember(key, id)
                            render()
                        }
                        true
                    }
                }
            }
        }
        if (current == null) tools.action("Create $key source") {
            confirm("Create $name?", "Create") {
                request("Creating source…", create) { id ->
                    remember(key, id)
                    render()
                }
            }
        }
    }

    private fun confirm(title: String, action: String, run: () -> Unit) {
        if (!running) AlertDialog.Builder(this).setTitle(title).setNegativeButton("Cancel", null)
            .setPositiveButton(action) { _, _ -> run() }.show()
    }

    override fun onDestroy() {
        closed = true
        accessToken = null
        api = null
        executor.shutdownNow()
        super.onDestroy()
    }

    private companion object {
        const val CONSENT = 10
        val SECTIONS = setOf("Calendar", "Tasks", "Gmail", "Journal", "Notes", "Google access")
    }
}
