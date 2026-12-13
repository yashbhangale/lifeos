package com.lifeos.launcher

import android.app.AlertDialog
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.graphics.drawable.Drawable
import android.util.LruCache
import android.text.TextWatcher
import android.text.Editable
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import androidx.activity.ComponentActivity
import org.json.JSONArray
import org.json.JSONObject
import java.text.Collator
import java.time.LocalDate
import java.util.concurrent.Executors

class MainActivity : ComponentActivity() {
    private data class PhoneApp(val name: String, val component: ComponentName, val icon: Int) {
        val id: String get() = component.flattenToString()
    }
    private data class Link(val name: String, val url: String)
    private val labLinks = if (BuildConfig.LAB_DOMAIN.isBlank()) emptyList() else listOf(
        "Nextcloud" to "nextcloud", "Home Assistant" to "ha", "Jellyfin" to "jellyfin",
        "Kavita" to "kavita", "Paperless" to "paperless", "Files" to "files", "Grafana" to "grafana",
        "Argo CD" to "argocd", "Open WebUI" to "openui", "Rocket.Chat" to "chat", "Kasm" to "kasm",
        "Supabase API" to "sb", "qBittorrent" to "torrent", "SSH web gateway" to "ssh"
    ).map { (name, host) -> Link(name, "https://$host.${BuildConfig.LAB_DOMAIN}") }
    private lateinit var page: LinearLayout
    private lateinit var drawer: View
    private lateinit var scroll: View
    private lateinit var search: EditText
    private lateinit var appCount: TextView
    private lateinit var sshFrame: FrameLayout
    private var sshPage: SshTerminalPage? = null
    private lateinit var dashboard: Dashboard
    private val preferences by lazy { store() }
    private val appLoader = Executors.newSingleThreadExecutor()
    private var loadingApps = false
    private var closed = false
    private var apps = emptyList<PhoneApp>()
    private var filtered = emptyList<PhoneApp>()
    private val iconCache = LruCache<String, Drawable.ConstantState>(40)
    private var tab = "Home"
    private val adapter = object : BaseAdapter() {
        override fun getCount() = filtered.size
        override fun getItem(position: Int) = filtered[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val row = convertView ?: layoutInflater.inflate(R.layout.app_row, parent, false)
            val app = getItem(position)
            row.findViewById<TextView>(R.id.app_label).text = app.name
            row.findViewById<TextView>(R.id.app_pin).text = if (app.id in pins()) "★" else ""
            val icon = iconCache.get(app.id)?.newDrawable(resources) ?: run {
                val drawable = if (app.icon != 0) packageManager.getDrawable(app.component.packageName, app.icon, null)
                    else null
                drawable?.constantState?.let { iconCache.put(app.id, it) }
                drawable
            }
            row.findViewById<ImageView>(R.id.app_icon).setImageDrawable(icon ?: packageManager.defaultActivityIcon)
            return row
        }
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.activity_main)
        page = findViewById(R.id.page)
        drawer = findViewById(R.id.drawer)
        scroll = findViewById(R.id.page_scroll)
        sshFrame = findViewById(R.id.ssh_page)
        findViewById<SwipePagesLayout>(R.id.page_frame).apply {
            canTurn = { direction -> tabIndex(direction) in TABS.indices }
            turn = { direction -> TABS.getOrNull(tabIndex(direction))?.let { show(it.second) } }
        }
        search = findViewById(R.id.search)
        appCount = findViewById(R.id.apps_count)
        dashboard = Dashboard(this, state, { if (tab == "Home") home() }, ::googleScreen, ::openHealth)
        val list = findViewById<ListView>(R.id.apps)
        list.adapter = adapter
        list.setOnItemClickListener { _, _, index, _ -> launch(filtered[index]) }
        list.setOnItemLongClickListener { _, _, index, _ ->
            val app = filtered[index]
            val pinned = app.id in pins()
            choose(app.name, listOf(if (pinned) "Remove from Home" else "Pin to Home", "App info")) {
                if (it == 0) togglePin(app) else openAppInfo(app)
            }
            true
        }
        search.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(value: Editable?) = filter()
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
        })
        (TABS + (R.id.settings to "Settings")).forEach { (id, name) ->
            findViewById<Button>(id).setOnClickListener { show(name) }
        }
        show(state?.getString("tab") ?: "Home")
    }

    override fun onResume() {
        super.onResume()
        if (tab == "Apps" || tab == "Home" && pins().isNotEmpty()) loadApps()
        if (tab == "Home") home()
        dashboard.foreground()
    }

    override fun onPause() {
        dashboard.background()
        super.onPause()
    }

    override fun onDestroy() {
        closed = true
        appLoader.shutdownNow()
        sshPage?.close()
        dashboard.close()
        super.onDestroy()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("tab", tab)
        dashboard.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    @Deprecated("Uses platform activity results on Android 8 and newer")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == GOOGLE_SCREEN) dashboard.refreshAfterGoogle()
        else if (requestCode == HEALTH_SCREEN && data?.getBooleanExtra("manual_health", false) == true) show("Health")
        else if (sshPage?.onResult(requestCode, resultCode, data) != true) dashboard.handleResult(requestCode, resultCode)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        show("Home")
    }

    @Deprecated("Uses legacy back dispatch on Android 8 and newer")
    override fun onBackPressed() {
        if (tab != "Home") show("Home") else super.onBackPressed()
    }

    private fun show(name: String) {
        val animate = tab != name
        val leavingDrawer = tab == "Apps" && name != "Apps"
        if (tab == "SSH" && name != "SSH") sshPage?.hideKeyboard()
        tab = name
        if (name != "Home") dashboard.hide()
        drawer.visibility = if (name == "Apps") View.VISIBLE else View.GONE
        scroll.visibility = if (name == "Apps" || name == "SSH") View.GONE else View.VISIBLE
        sshFrame.visibility = if (name == "SSH") View.VISIBLE else View.GONE
        val secure = android.view.WindowManager.LayoutParams.FLAG_SECURE
        if (name == "SSH") window.addFlags(secure) else window.clearFlags(secure)
        if (leavingDrawer) {
            (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager)
                .hideSoftInputFromWindow(search.windowToken, 0)
            search.clearFocus()
        }
        for ((id, section) in TABS + (R.id.settings to "Settings")) {
            findViewById<Button>(id).apply {
                isSelected = section == name
                setTextColor(getColor(if (isSelected) R.color.cyan else R.color.muted))
            }
        }
        scroll.scrollTo(0, 0)
        when (name) {
            "Home" -> home()
            "Apps" -> loadApps()
            "Google" -> google()
            "Lab" -> lab()
            "SSH" -> if (sshPage == null) sshPage = SshTerminalPage(this, sshFrame)
            "Settings" -> settings()
            "Goals", "Health" -> local(name)
        }
        if (animate) when (name) {
            "Apps" -> drawer.revealHud()
            "SSH" -> sshFrame.revealHud()
            else -> scroll.revealHud()
        }
    }

    private fun tabIndex(direction: Int): Int {
        val index = TABS.indexOfFirst { (_, section) -> section == tab }
        return if (index < 0) -1 else index + direction
    }

    private fun loadApps() {
        if (loadingApps) return
        loadingApps = true
        appLoader.execute {
            val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val collator = Collator.getInstance()
            val installed = packageManager.queryIntentActivities(launcherIntent, 0).asSequence()
                .filter { it.activityInfo.packageName != packageName }
                .map { PhoneApp(it.loadLabel(packageManager).toString(),
                    ComponentName(it.activityInfo.packageName, it.activityInfo.name), it.iconResource) }
                .distinctBy { it.id }
                .sortedWith(compareBy(collator) { it.name }).toList()
            runOnUiThread {
                if (closed) return@runOnUiThread
                loadingApps = false
                apps = installed
                filter()
                if (tab == "Home") home()
            }
        }
    }

    private fun filter() {
        val query = search.text.toString().trim()
        filtered = apps.filter { it.name.contains(query, ignoreCase = true) }
        appCount.text = if (loadingApps && apps.isEmpty()) "Loading apps…" else
            if (query.isEmpty()) "${apps.size} apps · hold to pin" else "${filtered.size} matches"
        adapter.notifyDataSetChanged()
    }

    private fun pins() = preferences.getString("pins", "").orEmpty().lineSequence().filter { it.isNotBlank() }.toList()

    private fun togglePin(app: PhoneApp) {
        val current = pins()
        if (app.id !in current && current.size == 8) {
            message("Home has room for eight pinned apps.")
            return
        }
        val updated = if (app.id in current) current - app.id else current + app.id
        preferences.edit().putString("pins", updated.joinToString("\n")).apply()
        adapter.notifyDataSetChanged()
        if (tab == "Home") home()
    }

    private fun launch(app: PhoneApp) {
        val intent = Intent.makeMainActivity(app.component)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        runCatching { startActivity(intent) }
            .onFailure { message("This app is unavailable."); loadApps() }
    }

    private fun openAppInfo(app: PhoneApp) {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            android.net.Uri.fromParts("package", app.component.packageName, null)))
    }

    private fun home() {
        page.removeAllViews()
        dashboard.render(page, ::homeShortcuts)
    }

    private fun homeShortcuts() {
        val installed = apps.associateBy { it.id }
        val favorites = pins().mapNotNull(installed::get)
        val strip = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
        val shortcuts = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        strip.addView(shortcuts)
        page.addView(strip)
        fun shortcut(label: String, click: () -> Unit) = shortcuts.action(label, click).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48))
                .also { it.marginEnd = dp(6); it.bottomMargin = dp(8) }
            maxWidth = dp(180)
            isSingleLine = true
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        shortcut("Health details") { openHealth(HealthPane.OVERVIEW) }
        shortcut("SSH") { show("SSH") }
        shortcut("Edit Home") { dashboard.edit() }
        favorites.forEach { app ->
            shortcut(app.name) { launch(app) }.setOnLongClickListener {
                choose(app.name, listOf("Remove from Home", "App info")) {
                    if (it == 0) togglePin(app) else openAppInfo(app)
                }
                true
            }
        }
    }

    private fun google() {
        page.removeAllViews()
        page.hudSection("GOOGLE WORKSPACE")
        page.hudGrid(listOf(
            HudItem("Calendar", "Agenda and events") { googleScreen("Calendar") },
            HudItem("Tasks", "Lists and due dates") { googleScreen("Tasks") },
            HudItem("Gmail", "Inbox and priority mail") { googleScreen("Gmail") },
            HudItem("Drive", "Files and folders") { openHttps("https://drive.google.com/") }
        ))
        page.hudSection("NOTES & PLANNING")
        page.hudGrid(listOf(
            HudItem("Journal", "Google Docs entries") { googleScreen("Journal") },
            HudItem("Drive notes", "Notes and checklists") { googleScreen("Notes") },
            HudItem("Keep") { openHttps("https://keep.google.com/") },
            HudItem("Google Docs") { openHttps("https://docs.google.com/") },
            HudItem("Goals") { show("Goals") },
            HudItem("Health details") { openHealth(HealthPane.OVERVIEW) }
        ))
    }

    private fun googleScreen(name: String) {
        @Suppress("DEPRECATION")
        startActivityForResult(Intent(this, GoogleActivity::class.java).putExtra("section", name), GOOGLE_SCREEN)
    }

    private fun openHealth(pane: HealthPane) {
        @Suppress("DEPRECATION")
        startActivityForResult(Intent(this, HealthActivity::class.java).putExtra("health_pane", pane.name), HEALTH_SCREEN)
    }

    private fun lab() {
        page.removeAllViews()
        page.hudSection("HOME LAB")
        page.hudPanel().apply {
            label("SSH terminal", 20f, true)
            label(if (BuildConfig.TAILSCALE_SSH_HOST.isBlank()) "Open a remote shell"
                else "Tailscale · ${BuildConfig.TAILSCALE_SSH_HOST}", 13f)
            action("Open terminal") { show("SSH") }
        }
        val groups = linkedMapOf(
            "CONTROL & MONITORING" to listOf("Home Assistant", "Grafana", "Argo CD", "Supabase API", "SSH web gateway"),
            "FILES & MEDIA" to listOf("Nextcloud", "Files", "Paperless", "Jellyfin", "Kavita", "qBittorrent"),
            "WORKSPACES & CHAT" to listOf("Open WebUI", "Rocket.Chat", "Kasm")
        )
        if (labLinks.isNotEmpty()) {
            for ((group, names) in groups) {
                page.hudSection(group)
                page.hudGrid(labLinks.filter { it.name in names }.map { link ->
                    HudItem(link.name) { openHttps(link.url) }
                })
            }
        }
        val customLinks = jsonObjects(preferences.getString("links", null)).map {
            Link(it.getString("name"), it.getString("url"))
        }
        page.hudSection(if (labLinks.isEmpty()) "SERVICES" else "CUSTOM SERVICES")
        page.hudGrid(customLinks.map { link -> HudItem(link.name) { openHttps(link.url) } })
        page.action("Add service") {
            form("Add service", listOf(Field("Name"), Field("HTTPS address"))) { (label, url) ->
                val uri = android.net.Uri.parse(url)
                if (label.isBlank() || uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null) {
                    message("Enter a name and an HTTPS address.")
                    false
                } else {
                    val links = jsonObjects(preferences.getString("links", null))
                    links.add(JSONObject().put("name", label).put("url", url))
                    preferences.edit().putString("links", JSONArray(links).toString()).apply()
                    lab()
                    true
                }
            }
        }
        val custom = jsonObjects(preferences.getString("links", null))
        if (custom.isNotEmpty()) page.action("Remove a custom service") {
            choose("Remove service", custom.map { it.getString("name") }) { index ->
                custom.removeAt(index)
                preferences.edit().putString("links", JSONArray(custom).toString()).apply()
                lab()
            }
        }
    }

    private fun settings() {
        page.removeAllViews()
        page.hudSection("LAUNCHER")
        page.hudGrid(listOf(
            HudItem("Default home app") { startActivity(Intent(Settings.ACTION_HOME_SETTINGS)) },
            HudItem("Edit Home dashboard") { dashboard.edit() },
            HudItem("Android settings") { startActivity(Intent(Settings.ACTION_SETTINGS)) }
        ))
        page.hudSection("CONNECTIONS")
        page.hudGrid(listOf(
            HudItem("Google access") { googleScreen("Google access") },
            HudItem("Health data") { openHealth(HealthPane.OVERVIEW) },
            HudItem("SSH terminal") { show("SSH") }
        ))
    }

    private fun local(name: String) {
        val key = "local_$name"
        val items = jsonObjects(preferences.getString(key, null))
        fun save() {
            preferences.edit().putString(key, JSONArray(items).toString()).apply()
            local(name)
        }
        page.removeAllViews()
        page.label(if (name == "Goals") "Goals" else "Health log", 29f, true)
        page.action(if (name == "Goals") "Add goal" else "Log a metric") {
            val labels = if (name == "Goals") listOf(Field("Goal"), Field("Details", multiline = true))
                else listOf(Field("Metric"), Field("Value and unit"))
            form(name, labels) { (title, details) ->
                if (title.isBlank() || name == "Health" && details.isBlank()) {
                    message("Fill in the required fields.")
                    false
                } else {
                    items.add(0, JSONObject().put("title", title).put("details", details)
                        .put("date", LocalDate.now().toString()))
                    save()
                    true
                }
            }
        }
        if (items.isEmpty()) page.label("No entries yet.")
        items.forEachIndexed { index, item ->
            val title = item.getString("title")
            val detail = listOf(item.optString("details"), item.optString("date")).filter { it.isNotBlank() }
            val prefix = if (name == "Goals" && item.optBoolean("done")) "✓ " else ""
            page.action(prefix + title + "\n" + detail.joinToString(" · ")) {
                val dialog = AlertDialog.Builder(this).setTitle(title).setMessage(detail.joinToString("\n"))
                    .setNegativeButton("Close", null).setNeutralButton("Delete") { _, _ ->
                        items.removeAt(index)
                        save()
                    }
                if (name == "Goals") dialog.setPositiveButton("Toggle complete") { _, _ ->
                    item.put("done", !item.optBoolean("done"))
                    save()
                }
                dialog.show()
            }
        }
    }

    private companion object {
        const val GOOGLE_SCREEN = 60
        const val HEALTH_SCREEN = 65
        val TABS = listOf(R.id.home to "Home", R.id.all_apps to "Apps", R.id.google to "Google",
            R.id.lab to "Lab", R.id.ssh to "SSH")
    }
}

internal fun jsonObjects(raw: String?): MutableList<JSONObject> =
    runCatching { JSONArray(raw ?: "[]").objects().toMutableList() }.getOrDefault(mutableListOf())

internal fun JSONArray?.objects(): List<JSONObject> =
    if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }
