package com.lifeos.launcher

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

internal fun Activity.dp(value: Int) = (value * resources.displayMetrics.density + .5f).toInt()
internal fun Activity.store() = getSharedPreferences("lifeos", android.content.Context.MODE_PRIVATE)

internal fun Activity.message(text: String) = Toast.makeText(this, text, Toast.LENGTH_SHORT).show()

internal fun Activity.openHttps(url: String) {
    val uri = Uri.parse(url)
    if (uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null) {
        message("Enter an HTTPS address.")
        return
    }
    runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
        .onFailure { message("No browser is available.") }
}

internal fun LinearLayout.label(value: String, size: Float = 15f, accent: Boolean = false): TextView {
    val host = context as Activity
    return TextView(host).apply {
        text = value
        textSize = size
        setTextColor(host.getColor(if (accent) R.color.cyan else R.color.muted))
        setPadding(0, host.dp(8), 0, host.dp(8))
        if (size >= 22) setTypeface(typeface, Typeface.BOLD)
        this@label.addView(this)
    }
}

internal fun LinearLayout.action(value: String, run: () -> Unit): Button {
    val host = context as Activity
    return Button(host).apply {
        text = value
        isAllCaps = false
        textSize = 16f
        gravity = android.view.Gravity.CENTER_VERTICAL or android.view.Gravity.START
        minimumHeight = host.dp(48)
        setTextColor(host.getColor(R.color.cyan))
        setPadding(host.dp(14), host.dp(8), host.dp(14), host.dp(8))
        background = android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(host.getColor(R.color.cyan) and 0x33ffffff),
            GradientDrawable().apply {
                setColor(host.getColor(R.color.surface))
                cornerRadius = host.dp(10).toFloat()
            },
            null
        )
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            .apply { bottomMargin = host.dp(6) }
        setOnClickListener { run() }
        this@action.addView(this)
    }
}

internal data class Field(val label: String, val value: String = "", val multiline: Boolean = false)

internal fun Activity.form(title: String, fields: List<Field>, submit: String = "Save",
                           onSave: (List<String>) -> Boolean) {
    val body = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(22), 0, dp(22), dp(8))
    }
    val inputs = fields.map { field ->
        body.label(field.label)
        EditText(this).apply {
            isSingleLine = !field.multiline
            if (field.multiline) minLines = 3
            setText(field.value)
            body.addView(this, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
    }
    val scroll = android.widget.ScrollView(this).apply { addView(body) }
    val dialog = AlertDialog.Builder(this).setTitle(title).setView(scroll)
        .setNegativeButton("Cancel", null).setPositiveButton(submit, null).create()
    dialog.setOnShowListener {
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            if (onSave(inputs.zip(fields) { input, field ->
                    input.text.toString().let { if (field.multiline) it else it.trim() }
                })) dialog.dismiss()
        }
    }
    dialog.show()
}

internal fun Activity.choose(title: String, choices: List<String>, select: (Int) -> Unit) {
    AlertDialog.Builder(this).setTitle(title)
        .setItems(choices.toTypedArray()) { _, index -> select(index) }
        .setNegativeButton("Cancel", null).show()
}

open class PanelActivity : Activity() {
    protected lateinit var content: LinearLayout

    protected fun panel(title: String) {
        setContentView(R.layout.activity_panel)
        findViewById<TextView>(R.id.title).text = title
        findViewById<Button>(R.id.back).setOnClickListener { finish() }
        content = findViewById(R.id.content)
    }
}
