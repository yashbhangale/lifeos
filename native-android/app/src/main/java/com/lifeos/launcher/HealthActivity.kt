package com.lifeos.launcher

import android.app.DatePickerDialog
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import androidx.activity.ComponentActivity
import androidx.health.connect.client.HealthConnectClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

class HealthActivity : ComponentActivity() {
    private lateinit var content: LinearLayout
    private lateinit var segments: LinearLayout
    private lateinit var dayButton: Button
    private lateinit var next: Button
    private lateinit var scroll: View
    private var day = LocalDate.now()
    private var pane = HealthPane.OVERVIEW
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var reading: Job? = null
    private var current: Pair<LocalDate, HealthPane>? = null
    private val requestPermissions = registerForActivityResult(HealthData.permissionRequest) { load() }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.activity_health)
        content = findViewById(R.id.health_content)
        segments = findViewById(R.id.health_sections)
        scroll = findViewById(R.id.health_scroll)
        dayButton = findViewById(R.id.health_day)
        next = findViewById(R.id.health_next)
        day = state?.getString("date")?.let(LocalDate::parse) ?: LocalDate.now()
        pane = (state?.getString("pane") ?: intent.getStringExtra("health_pane"))?.let(HealthPane::valueOf)
            ?: HealthPane.OVERVIEW
        findViewById<Button>(R.id.health_back).setOnClickListener { finish() }
        findViewById<Button>(R.id.health_access).setOnClickListener { accessMenu() }
        findViewById<Button>(R.id.health_previous).setOnClickListener { date(day.minusDays(1)) }
        dayButton.setOnClickListener {
            DatePickerDialog(this, { _, year, month, selected ->
                date(LocalDate.of(year, month + 1, selected))
            }, day.year, day.monthValue - 1, day.dayOfMonth).apply {
                datePicker.maxDate = LocalDate.now().atTime(23, 59).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
                show()
            }
        }
        next.setOnClickListener { if (day < LocalDate.now()) date(day.plusDays(1)) }
        updateNavigation()
    }

    override fun onResume() {
        super.onResume()
        load()
    }

    override fun onStop() {
        reading?.cancel()
        super.onStop()
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("date", day.toString())
        outState.putString("pane", pane.name)
        super.onSaveInstanceState(outState)
    }

    private fun date(value: LocalDate) {
        if (value > LocalDate.now() || day == value) return
        day = value
        updateNavigation()
        load()
    }

    private fun updateNavigation() {
        segments.hudSegments(HealthPane.entries.map(HealthPane::label), pane.ordinal) {
            pane = HealthPane.entries[it]
            updateNavigation()
            load()
        }
        dayButton.text = if (day == LocalDate.now()) "Today · ${day.format(DAY)}" else day.format(DAY)
        next.isEnabled = day < LocalDate.now()
    }

    private fun load() {
        val selection = day to pane
        if (reading?.isActive == true && current == selection) return
        reading?.cancel()
        if (current != selection || content.childCount == 0) {
            content.removeAllViews()
            content.label("Reading Health Connect…")
            scroll.scrollTo(0, 0)
        }
        current = selection
        reading = scope.launch {
            val report = try {
                withTimeout(12_000) { withContext(Dispatchers.IO) { HealthData.report(this@HealthActivity, selection.first, selection.second) } }
            } catch (_: TimeoutCancellationException) {
                HealthReport(note = "Health Connect timed out.", morePermissions = true)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: SecurityException) {
                HealthReport(note = "Check permissions for this data in Health Connect.", morePermissions = true)
            } catch (_: Exception) {
                HealthReport(note = "Could not read this date from Health Connect.", morePermissions = true)
            }
            if (current == selection) render(report)
        }
    }

    private fun render(report: HealthReport) {
        val previousScroll = scroll.scrollY
        content.removeAllViews()
        if (report.metrics.isNotEmpty()) {
            content.hudSection(when (pane) {
                HealthPane.OVERVIEW -> "DAILY SUMMARY"
                HealthPane.ACTIVITY -> "ACTIVITY TOTALS"
                HealthPane.HEART -> "HEART & OXYGEN"
                HealthPane.SLEEP -> "SLEEP SUMMARY"
            })
            content.hudGrid(report.metrics.map { metric ->
                HudItem(metric.label, metric.value, if (metric.value == "Allow access") ::requestAccess else null)
            })
        }
        report.chart?.let { chart ->
            content.hudPanel().apply {
                hudSection(chart.label)
                val plot = HudChart(this@HealthActivity, chart.points, chart.line)
                plot.contentDescription = chart.label + ". " + chart.points.filter { it.value != null }
                    .joinToString(", ") { point -> "${point.label} ${point.value?.toInt()}" }
                addView(plot, LinearLayout.LayoutParams(-1, dp(118)))
            }
        }
        report.entriesTitle?.let { heading ->
            content.hudSection(heading)
            if (report.entries.isEmpty()) content.label("No records for this day.")
            report.entries.forEach { entry ->
                content.hudPanel().apply {
                    label(entry.title, 16f, true)
                    label(entry.detail, 14f)
                }
            }
        }
        if (report.timeline.isNotEmpty()) {
            content.hudSection("MOVEMENT BY TIME")
            content.hudPanel().apply {
                report.timeline.forEach { entry ->
                    label(entry.title, 14f, true)
                    label(entry.detail, 14f)
                }
            }
        }
        report.note?.let { content.label(it, 14f) }
        if (report.morePermissions) content.action("Allow more Health Connect data") { requestAccess() }
        if (pane == HealthPane.OVERVIEW) content.action("Manual health logs") { manualLogs() }
        scroll.post { scroll.scrollTo(0, previousScroll) }
        content.revealHud()
    }

    private fun accessMenu() {
        choose("Health data", listOf("Allow data for ${pane.label.lowercase()}", "Manage Health Connect",
            "Privacy", "Manual health logs", "Refresh readings")) {
            when (it) {
                0 -> requestAccess()
                1 -> openManageData()
                2 -> startActivity(Intent(this, HealthPrivacyActivity::class.java))
                3 -> manualLogs()
                4 -> load()
            }
        }
    }

    private fun requestAccess() {
        if (HealthData.availability(this) != null) {
            if (HealthConnectClient.getSdkStatus(this) == HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
                openHttps("https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata")
            } else message("Health Connect is unavailable on this phone.")
            return
        }
        scope.launch {
            try {
                val missing = withTimeout(5_000) {
                    HealthData.permissionsFor(pane) - HealthConnectClient.getOrCreate(this@HealthActivity)
                        .permissionController.getGrantedPermissions()
                }
                if (missing.isEmpty()) openManageData() else requestPermissions.launch(missing)
            } catch (_: TimeoutCancellationException) {
                message("Health Connect did not respond.")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                openManageData()
            }
        }
    }

    private fun openManageData() {
        runCatching { startActivity(HealthConnectClient.getHealthConnectManageDataIntent(this)) }
            .onFailure { message("Open Health Connect from Android Settings.") }
    }

    private fun manualLogs() {
        setResult(RESULT_OK, Intent().putExtra("manual_health", true))
        finish()
    }

    private companion object {
        val DAY = DateTimeFormatter.ofPattern("d MMM")
    }
}
