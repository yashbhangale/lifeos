package com.lifeos.launcher

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.text.InputType
import android.view.KeyEvent
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.util.concurrent.Executors

internal class SshTerminalPage(private val activity: Activity, frame: FrameLayout) {
    private enum class Profile(val label: String, val prefix: String? = null) {
        TAILSCALE("Home lab · Tailscale"),
        LAN("Home lab · Local Wi-Fi"),
        CUSTOM("Custom OpenSSH", "ssh_"),
        CUSTOM_TAILSCALE("Custom Tailscale SSH", "ssh_custom_tailnet_")
    }

    private val preferences = activity.store()
    private val root = activity.layoutInflater.inflate(R.layout.ssh_terminal, frame, false)
    private val terminal = root.findViewById<TerminalSurface>(R.id.ssh_surface)
    private val profileButton = root.findViewById<Button>(R.id.ssh_profile)
    private val connectButton = root.findViewById<Button>(R.id.ssh_connect)
    private val status = root.findViewById<TextView>(R.id.ssh_status)
    private val authorize = root.findViewById<Button>(R.id.ssh_authorize)
    private val keys = root.findViewById<LinearLayout>(R.id.ssh_keys)
    private val keyLoader = Executors.newSingleThreadExecutor()
    private var connection: SshConnection? = null
    private var privateKey: ByteArray? = null
    private var authUrl: String? = null
    private var closed = false
    private var loadingKey = false
    private val profiles = buildList {
        if (BuildConfig.TAILSCALE_SSH_HOST.isNotBlank() && BuildConfig.TAILSCALE_SSH_FINGERPRINT.isNotBlank()) add(Profile.TAILSCALE)
        if (BuildConfig.SSH_HOST.isNotBlank() && BuildConfig.SSH_FINGERPRINT.isNotBlank()) add(Profile.LAN)
        add(Profile.CUSTOM)
        add(Profile.CUSTOM_TAILSCALE)
    }
    private var profile = profiles.firstOrNull { it.name == preferences.getString("ssh_profile", null) } ?: profiles.first()

    init {
        frame.addView(root)
        profileButton.setOnClickListener {
            if (connection == null && !loadingKey) {
                activity.choose("SSH connection", profiles.map(Profile::label)) { select(profiles[it]) }
            }
        }
        connectButton.setOnClickListener {
            if (connection != null) disconnect() else connect()
        }
        authorize.setOnClickListener { authUrl?.let { activity.openHttps(it) } }
        keyButton("⌨", "Show keyboard") { terminal.showKeyboard() }
        keyButton("Esc", "Escape") { terminal.sendKey(KeyEvent.KEYCODE_ESCAPE) }
        keyButton("Tab", "Tab") { terminal.sendKey(KeyEvent.KEYCODE_TAB) }
        val control = keyButton("Ctrl", "Control") { terminal.toggleControl() }
        terminal.controlChanged = control::setSelected
        for ((code, text, description) in listOf(
            Triple(KeyEvent.KEYCODE_DPAD_LEFT, "←", "Left arrow"),
            Triple(KeyEvent.KEYCODE_DPAD_DOWN, "↓", "Down arrow"),
            Triple(KeyEvent.KEYCODE_DPAD_UP, "↑", "Up arrow"),
            Triple(KeyEvent.KEYCODE_DPAD_RIGHT, "→", "Right arrow")
        )) {
            keyButton(text, description) { terminal.sendKey(code) }
        }
        terminal.send = { connection?.write(it) }
        terminal.resized = { connection?.resize(it) }
        updateControls()
        showTarget()
    }

    private fun keyButton(text: String, description: String, onPress: () -> Unit): Button {
        val button = Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
            this.text = text
            isAllCaps = false
            contentDescription = description
            minWidth = activity.dp(42)
            minimumWidth = activity.dp(42)
            setPadding(activity.dp(4), 0, activity.dp(4), 0)
            setTextColor(android.content.res.ColorStateList(
                arrayOf(intArrayOf(android.R.attr.state_selected), intArrayOf()),
                intArrayOf(activity.getColor(R.color.cyan), activity.getColor(R.color.text))
            ))
            setOnClickListener { onPress() }
        }
        keys.addView(button, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.MATCH_PARENT))
        return button
    }

    private fun select(value: Profile) {
        profile = value
        preferences.edit().putString("ssh_profile", value.name).apply()
        authUrl = null
        showTarget()
        if (value.prefix != null) editCustom()
        updateControls()
    }

    private fun target(): SshTarget? {
        val target = when (profile) {
            Profile.TAILSCALE -> SshTarget(BuildConfig.TAILSCALE_SSH_HOST, 22, BuildConfig.SSH_USER,
                BuildConfig.TAILSCALE_SSH_FINGERPRINT, true)
            Profile.LAN -> SshTarget(BuildConfig.SSH_HOST, 22, BuildConfig.SSH_USER, BuildConfig.SSH_FINGERPRINT, false)
            Profile.CUSTOM, Profile.CUSTOM_TAILSCALE -> customTarget(profile)
        }
        return target.takeIf(::valid)
    }

    private fun valid(target: SshTarget) = target.host.matches(HOST) && target.port in 1..65535 &&
        target.user.isNotBlank() && target.fingerprint.matches(FINGERPRINT)

    private fun showTarget() {
        profileButton.text = profile.label
        val target = target()
        status.text = if (target == null) "Configure your SSH host." else "${target.user}@${target.host}:${target.port}"
    }

    private fun customTarget(value: Profile): SshTarget {
        val prefix = requireNotNull(value.prefix)
        return SshTarget(preferences.getString("${prefix}host", "").orEmpty(),
            preferences.getString("${prefix}port", "22")?.toIntOrNull() ?: 0,
            preferences.getString("${prefix}user", BuildConfig.SSH_USER).orEmpty(),
            preferences.getString("${prefix}pin", "").orEmpty(), value == Profile.CUSTOM_TAILSCALE)
    }

    private fun editCustom() {
        val value = profile
        val prefix = value.prefix ?: return
        val saved = customTarget(value)
        activity.form(value.label, listOf(
            Field("Host", saved.host),
            Field("Port", saved.port.takeIf { it > 0 }?.toString().orEmpty()),
            Field("Username", saved.user),
            Field("Verified SHA256 fingerprint", saved.fingerprint)
        )) { (host, port, user, fingerprint) ->
            val custom = SshTarget(host, port.toIntOrNull() ?: 0, user, fingerprint.trimEnd('='), saved.tailscale)
            if (!valid(custom)) {
                activity.message("Enter a host, port, username, and verified SHA256 fingerprint.")
                false
            } else {
                preferences.edit().putString("${prefix}host", custom.host).putString("${prefix}port", custom.port.toString())
                    .putString("${prefix}user", custom.user).putString("${prefix}pin", custom.fingerprint).apply()
                showTarget()
                true
            }
        }
    }

    private fun connect() {
        val target = target()
        if (target == null) {
            editCustom()
            return
        }
        if (target.tailscale) begin(target, byteArrayOf(), null) else credentials(target)
    }

    private fun credentials(target: SshTarget) {
        val body = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(activity.dp(20), 0, activity.dp(20), 0)
        }
        val key = privateKey
        val input = EditText(activity).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            hint = if (key == null) "SSH password" else "Private key passphrase (if set)"
            isSingleLine = true
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        }
        body.addView(input)
        val dialog = AlertDialog.Builder(activity).setTitle("${target.user}@${target.host}")
            .setView(body).setNegativeButton("Cancel", null)
            .setPositiveButton("Connect") { _, _ ->
                val password = input.text.toString().toByteArray()
                input.text.clear()
                begin(target, password, key?.copyOf())
            }
        if (key == null) dialog.setNeutralButton("Choose key") { _, _ -> chooseKey() }
        else dialog.setNeutralButton("Forget key") { _, _ ->
            privateKey?.fill(0)
            privateKey = null
            credentials(target)
        }
        dialog.show()
    }

    @Suppress("DEPRECATION")
    private fun chooseKey() {
        runCatching {
            activity.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*"), PICK_KEY)
        }.onFailure { activity.message("Android’s file picker is unavailable.") }
    }

    fun onResult(request: Int, result: Int, data: Intent?): Boolean {
        if (request != PICK_KEY) return false
        val uri = data?.data ?: return true
        if (result != Activity.RESULT_OK || closed) return true
        loadingKey = true
        updateControls()
        keyLoader.execute {
            val value = runCatching {
                activity.contentResolver.openInputStream(uri)?.use { source ->
                    val bytes = ByteArray(64 * 1024)
                    try {
                        var length = 0
                        while (length < bytes.size) {
                            val count = source.read(bytes, length, bytes.size - length)
                            if (count < 0) break
                            length += count
                        }
                        check(source.read() == -1) { "Private key file exceeds 64 KiB." }
                        bytes.copyOf(length)
                    } finally {
                        bytes.fill(0)
                    }
                } ?: error("Could not read the private key.")
            }
            activity.runOnUiThread {
                if (closed) {
                    value.getOrNull()?.fill(0)
                    return@runOnUiThread
                }
                loadingKey = false
                value.onSuccess {
                    privateKey?.fill(0)
                    privateKey = it
                    activity.message("Private key selected. Tap Connect to use it.")
                }.onFailure { activity.message(it.message ?: "Could not open the private key.") }
                updateControls()
            }
        }
        return true
    }

    private fun begin(target: SshTarget, password: ByteArray, key: ByteArray?) {
        terminal.reset()
        terminal.enableInput(false)
        authUrl = null
        status.text = "Connecting to ${target.user}@${target.host}…"
        lateinit var active: SshConnection
        active = SshConnection(target, terminal.terminalSize,
            onReady = ready@ {
                if (connection !== active) return@ready
                authUrl = null
                status.text = "${target.user}@${target.host} · connected"
                terminal.enableInput(true)
                terminal.showKeyboard()
                updateControls()
            },
            onData = { if (connection === active) terminal.append(it) },
            onApproval = approval@ { url ->
                if (connection !== active) return@approval
                authUrl = url
                status.text = "Approve this session in Tailscale to open the shell."
                updateControls()
            },
            onClose = ended@ { reason ->
                if (connection !== active) return@ended
                connection = null
                status.text = reason
                terminal.enableInput(false)
                updateControls()
            })
        connection = active
        updateControls()
        active.start(password, key)
    }

    private fun disconnect() {
        connection?.disconnect()
        connection = null
        authUrl = null
        terminal.enableInput(false)
        status.text = "Disconnected."
        updateControls()
    }

    private fun updateControls() {
        connectButton.text = if (connection == null) "Connect" else "Disconnect"
        connectButton.isEnabled = !loadingKey
        profileButton.isEnabled = connection == null && !loadingKey
        authorize.visibility = if (authUrl == null) View.GONE else View.VISIBLE
    }

    fun hideKeyboard() = terminal.hideKeyboard()

    fun close() {
        closed = true
        connection?.disconnect()
        connection = null
        privateKey?.fill(0)
        keyLoader.shutdownNow()
    }

    private companion object {
        const val PICK_KEY = 64
        val HOST = Regex("[A-Za-z0-9.:-]{1,253}")
        val FINGERPRINT = Regex("SHA256:[A-Za-z0-9+/]{43}")
    }
}
