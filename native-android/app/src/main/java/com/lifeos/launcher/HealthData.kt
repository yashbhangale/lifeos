package com.lifeos.launcher

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.aggregate.AggregateMetric
import androidx.health.connect.client.aggregate.AggregationResult
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.request.AggregateGroupByDurationRequest
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.text.NumberFormat
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlin.reflect.KClass

internal enum class HealthPane(val label: String) { OVERVIEW("Overview"), ACTIVITY("Activity"), HEART("Heart"), SLEEP("Sleep") }

internal data class HealthMetricView(val label: String, val value: String)
internal data class HealthEntry(val title: String, val detail: String)
internal data class HealthChart(val label: String, val points: List<HudPoint>, val line: Boolean = false)
internal data class HealthReport(
    val metrics: List<HealthMetricView> = emptyList(),
    val chart: HealthChart? = null,
    val entriesTitle: String? = null,
    val entries: List<HealthEntry> = emptyList(),
    val note: String? = null,
    val morePermissions: Boolean = false,
    val timeline: List<HealthEntry> = emptyList()
)

internal object HealthData {
    private val activityRecords = setOf(StepsRecord::class, DistanceRecord::class, ActiveCaloriesBurnedRecord::class,
        TotalCaloriesBurnedRecord::class, ExerciseSessionRecord::class)
    private val heartRecords = setOf(HeartRateRecord::class, RestingHeartRateRecord::class,
        HeartRateVariabilityRmssdRecord::class, OxygenSaturationRecord::class)
    private val sleepRecords = setOf(SleepSessionRecord::class)
    val allPermissions = permissionsFor(HealthPane.OVERVIEW)
    val permissionRequest by lazy { PermissionController.createRequestPermissionResultContract() }

    fun permissionsFor(pane: HealthPane): Set<String> = when (pane) {
        HealthPane.OVERVIEW -> activityRecords + heartRecords + sleepRecords
        HealthPane.ACTIVITY -> activityRecords
        HealthPane.HEART -> heartRecords
        HealthPane.SLEEP -> sleepRecords
    }.map(::permission).toSet()

    fun availability(context: Context): String? = when (HealthConnectClient.getSdkStatus(context)) {
        HealthConnectClient.SDK_AVAILABLE -> null
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "Install or update Health Connect."
        else -> "Health Connect is unavailable on this phone."
    }

    suspend fun home(context: Context): List<String> {
        availability(context)?.let { return listOf(it) }
        val reader = Reader.open(context, LocalDate.now())
        if (reader.granted.intersect(allPermissions).isEmpty()) return listOf("Connect health data")
        val sums = reader.daily(includeHeart = true)
        val steps = sums?.get(StepsRecord.COUNT_TOTAL)
        val distance = sums?.get(DistanceRecord.DISTANCE_TOTAL)
        val heart = sums?.get(HeartRateRecord.BPM_AVG)
        val kcal = sums?.get(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
        return buildList {
            add(steps?.let { "${number(it)} steps" } ?: "Health overview")
            if (distance != null) add("${decimal(distance.inKilometers)} km today")
            if (kcal != null) add("${number(kcal.inKilocalories)} active kcal")
            if (heart != null) add("${number(heart)} bpm average")
            if (size == 1) add("Open for activity, heart and sleep.")
        }
    }

    suspend fun report(context: Context, date: LocalDate, pane: HealthPane): HealthReport {
        availability(context)?.let { return HealthReport(note = it, morePermissions = true) }
        val reader = Reader.open(context, date)
        val requested = permissionsFor(pane)
        val report = when (pane) {
            HealthPane.OVERVIEW -> reader.overview()
            HealthPane.ACTIVITY -> reader.activity()
            HealthPane.HEART -> reader.heart()
            HealthPane.SLEEP -> reader.sleep()
        }
        return report.copy(
            note = if (reader.granted.intersect(requested).isEmpty()) {
                "Allow Health Connect access to show these readings."
            } else report.note,
            morePermissions = !reader.granted.containsAll(requested)
        )
    }

    private class Reader(val context: Context, val date: LocalDate) {
        val client = HealthConnectClient.getOrCreate(context)
        val zone: ZoneId = ZoneId.systemDefault()
        val start: Instant = date.atStartOfDay(zone).toInstant()
        val end: Instant = minOf(Instant.now(), date.plusDays(1).atStartOfDay(zone).toInstant())
        val today = TimeRangeFilter.between(start, if (end > start) end else start.plusMillis(1))
        lateinit var granted: Set<String>
            private set

        fun permitted(type: KClass<out Record>) = permission(type) in granted

        suspend fun daily(includeHeart: Boolean): AggregationResult? {
            val metrics = buildSet<AggregateMetric<*>> {
                if (permitted(StepsRecord::class)) add(StepsRecord.COUNT_TOTAL)
                if (permitted(DistanceRecord::class)) add(DistanceRecord.DISTANCE_TOTAL)
                if (permitted(ActiveCaloriesBurnedRecord::class)) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
                if (permitted(TotalCaloriesBurnedRecord::class)) add(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
                if (permitted(ExerciseSessionRecord::class)) add(ExerciseSessionRecord.EXERCISE_DURATION_TOTAL)
                if (includeHeart && permitted(HeartRateRecord::class)) add(HeartRateRecord.BPM_AVG)
                if (includeHeart && permitted(RestingHeartRateRecord::class)) add(RestingHeartRateRecord.BPM_AVG)
            }
            return if (metrics.isEmpty()) null else client.aggregate(AggregateRequest(metrics, today))
        }

        suspend fun overview(): HealthReport {
            val totals = daily(includeHeart = true)
            val sleep = sleepSessions().maxByOrNull { it.endTime }
            val sleepTime = sleep?.let { Duration.between(it.startTime, it.endTime) }
            val metrics = activityTiles(totals).take(4) + listOf(
                tile("Heart rate · avg", HeartRateRecord::class, totals?.get(HeartRateRecord.BPM_AVG)?.let { "${number(it)} bpm" }),
                tile("Last sleep session", SleepSessionRecord::class, sleepTime?.let(::durationLabel))
            )
            return HealthReport(metrics, stepsWeek(), note = "Health Connect · device time zone")
        }

        suspend fun activity(): HealthReport {
            val totals = daily(includeHeart = false)
            val sessions = records(ExerciseSessionRecord::class, today, 24)
            val rangeMetrics = buildSet<AggregateMetric<*>> {
                if (permitted(StepsRecord::class)) add(StepsRecord.COUNT_TOTAL)
                if (permitted(DistanceRecord::class)) add(DistanceRecord.DISTANCE_TOTAL)
                if (permitted(ActiveCaloriesBurnedRecord::class)) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
            }
            val buckets = if (rangeMetrics.isEmpty()) emptyList() else client.aggregateGroupByDuration(
                AggregateGroupByDurationRequest(rangeMetrics, today, Duration.ofHours(3))
            )
            val timeline = buckets.mapNotNull { bucket ->
                val summary = listOfNotNull(
                    bucket.result[StepsRecord.COUNT_TOTAL]?.let { "${number(it)} steps" },
                    bucket.result[DistanceRecord.DISTANCE_TOTAL]?.let { "${decimal(it.inKilometers)} km" },
                    bucket.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.let { "${number(it.inKilocalories)} active kcal" }
                )
                if (summary.isEmpty()) null else HealthEntry("${time(bucket.startTime)}–${time(bucket.endTime)}",
                    summary.joinToString(" · "))
            }
            return HealthReport(activityTiles(totals), stepsWeek(), "Workout timeline",
                sessions.map { session ->
                    val duration = durationLabel(Duration.between(session.startTime, session.endTime))
                    HealthEntry(session.title?.takeIf { it.isNotBlank() } ?: exerciseName(session.exerciseType),
                        "${time(session.startTime)}–${time(session.endTime)} · $duration · ${source(session.metadata.dataOrigin.packageName)}")
                }, if (!permitted(ExerciseSessionRecord::class)) "Allow exercise access to see workouts." else null,
                timeline = timeline)
        }

        suspend fun heart(): HealthReport {
            val heartAllowed = permitted(HeartRateRecord::class)
            val metrics = buildSet<AggregateMetric<*>> {
                if (heartAllowed) addAll(setOf(HeartRateRecord.BPM_AVG, HeartRateRecord.BPM_MIN, HeartRateRecord.BPM_MAX))
                if (permitted(RestingHeartRateRecord::class)) add(RestingHeartRateRecord.BPM_AVG)
            }
            val total = if (metrics.isEmpty()) null else client.aggregate(AggregateRequest(metrics, today))
            val recent = records(HeartRateRecord::class, today, 12).flatMap { record ->
                record.samples.map { it to record.metadata.dataOrigin.packageName }
            }.filter { (sample, _) -> !sample.time.isBefore(start) && sample.time.isBefore(end) }
                .sortedByDescending { (sample, _) -> sample.time }.take(6)
            val hrv = records(HeartRateVariabilityRmssdRecord::class, today, 1).firstOrNull()
            val oxygen = records(OxygenSaturationRecord::class, today, 1).firstOrNull()
            val buckets = if (heartAllowed) client.aggregateGroupByDuration(AggregateGroupByDurationRequest(
                setOf(HeartRateRecord.BPM_AVG), today, Duration.ofHours(3)
            )) else emptyList()
            val chart = buckets.takeIf { it.isNotEmpty() }?.associateBy { it.startTime.atZone(zone).hour / 3 }?.let { byHour ->
                HealthChart("Heart rate · 3-hour averages", (0..7).map { index ->
                    HudPoint(byHour[index]?.result?.get(HeartRateRecord.BPM_AVG)?.toDouble(),
                        if (index % 2 == 0) "${(index * 3).toString().padStart(2, '0')}:00" else "")
                }, line = true)
            }
            fun bpm(value: Long?) = value?.let { "${number(it)} bpm" }
            return HealthReport(listOf(
                tile("Latest heart rate", HeartRateRecord::class, recent.firstOrNull()?.first?.let {
                    "${number(it.beatsPerMinute)} bpm · ${time(it.time)}"
                }),
                tile("Average", HeartRateRecord::class, bpm(total?.get(HeartRateRecord.BPM_AVG))),
                tile("Lowest", HeartRateRecord::class, bpm(total?.get(HeartRateRecord.BPM_MIN))),
                tile("Highest", HeartRateRecord::class, bpm(total?.get(HeartRateRecord.BPM_MAX))),
                tile("Resting · avg", RestingHeartRateRecord::class, bpm(total?.get(RestingHeartRateRecord.BPM_AVG))),
                tile("HRV · RMSSD", HeartRateVariabilityRmssdRecord::class,
                    hrv?.let { "${decimal(it.heartRateVariabilityMillis)} ms · ${time(it.time)}" }),
                tile("Blood oxygen", OxygenSaturationRecord::class,
                    oxygen?.let { "${decimal(it.percentage.value)}% · ${time(it.time)}" })
            ), chart, "Recent samples", recent.map { (sample, origin) ->
                HealthEntry("${number(sample.beatsPerMinute)} bpm", "${time(sample.time)} · ${source(origin)}")
            })
        }

        suspend fun sleep(): HealthReport {
            val sessions = sleepSessions()
            val latest = sessions.maxByOrNull { it.endTime }
            val duration = latest?.let { Duration.between(it.startTime, it.endTime) }
            val stages = latest?.stages.orEmpty()
            fun minutes(vararg types: Int): Long? =
                stages.filter { it.stage in types }.takeIf { it.isNotEmpty() }
                    ?.sumOf { Duration.between(it.startTime, it.endTime).toMinutes() }
            val deep = minutes(SleepSessionRecord.STAGE_TYPE_DEEP)
            val rem = minutes(SleepSessionRecord.STAGE_TYPE_REM)
            val light = minutes(SleepSessionRecord.STAGE_TYPE_LIGHT)
            val awake = minutes(SleepSessionRecord.STAGE_TYPE_AWAKE, SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
                SleepSessionRecord.STAGE_TYPE_OUT_OF_BED)
            fun stage(label: String, value: Long?) =
                tile(label, SleepSessionRecord::class, value?.let { durationLabel(Duration.ofMinutes(it)) })
            val chart = if (listOf(light, deep, rem, awake).any { it != null }) HealthChart("Last session · recorded stages",
                listOf(HudPoint(light?.toDouble(), "Light"), HudPoint(deep?.toDouble(), "Deep"),
                    HudPoint(rem?.toDouble(), "REM"), HudPoint(awake?.toDouble(), "Awake"))) else null
            return HealthReport(listOf(
                tile("Session duration", SleepSessionRecord::class, duration?.let(::durationLabel)),
                tile("Sleep window", SleepSessionRecord::class, latest?.let { "${time(it.startTime)}–${time(it.endTime)}" }),
                stage("Light sleep", light), stage("Deep sleep", deep), stage("REM sleep", rem), stage("Awake", awake)
            ), chart, "Sessions ending this day", sessions.map {
                val source = source(it.metadata.dataOrigin.packageName)
                HealthEntry(it.title?.takeIf(String::isNotBlank) ?: "Sleep session",
                    "${time(it.startTime)}–${time(it.endTime)} · ${durationLabel(Duration.between(it.startTime, it.endTime))} · $source")
            })
        }

        private suspend fun stepsWeek(): HealthChart? {
            if (!permitted(StepsRecord::class)) return null
            val first = date.minusDays(6)
            val localEnd = LocalDateTime.ofInstant(if (end > start) end else start.plusMillis(1), zone)
            val points = client.aggregateGroupByPeriod(AggregateGroupByPeriodRequest(setOf(StepsRecord.COUNT_TOTAL),
                TimeRangeFilter.between(first.atStartOfDay(), localEnd), Period.ofDays(1)))
                .associateBy { it.startTime.toLocalDate() }
            if (points.isEmpty()) return null
            val label = DateTimeFormatter.ofPattern("EEE")
            return HealthChart("Steps · 7 days", (0L..6L).map {
                val day = first.plusDays(it)
                HudPoint(points[day]?.result?.get(StepsRecord.COUNT_TOTAL)?.toDouble(), day.format(label))
            })
        }

        private suspend fun sleepSessions(): List<SleepSessionRecord> = records(
            SleepSessionRecord::class, TimeRangeFilter.between(start.minus(Duration.ofHours(18)),
                if (end > start) end else start.plusMillis(1)), 24
        ).filter { it.endTime.atZone(zone).toLocalDate() == date }

        private suspend fun <T : Record> records(type: KClass<T>, range: TimeRangeFilter, limit: Int): List<T> =
            if (!permitted(type)) emptyList()
            else client.readRecords(ReadRecordsRequest(type, range, ascendingOrder = false, pageSize = limit)).records

        private fun activityTiles(totals: AggregationResult?) = listOf(
            tile("Steps", StepsRecord::class, totals?.get(StepsRecord.COUNT_TOTAL)?.let(::number)),
            tile("Distance", DistanceRecord::class, totals?.get(DistanceRecord.DISTANCE_TOTAL)?.let { "${decimal(it.inKilometers)} km" }),
            tile("Active calories", ActiveCaloriesBurnedRecord::class, totals?.get(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
                ?.let { "${number(it.inKilocalories)} kcal" }),
            tile("Exercise time", ExerciseSessionRecord::class, totals?.get(ExerciseSessionRecord.EXERCISE_DURATION_TOTAL)
                ?.let(::durationLabel)),
            tile("Total calories", TotalCaloriesBurnedRecord::class, totals?.get(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
                ?.let { "${number(it.inKilocalories)} kcal" })
        )

        private fun tile(label: String, record: KClass<out Record>, value: String?) =
            HealthMetricView(label, value ?: if (permitted(record)) "No data" else "Allow access")

        private fun time(value: Instant) = value.atZone(zone).format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT))

        private fun source(name: String) = runCatching {
            context.packageManager.getApplicationInfo(name, 0).loadLabel(context.packageManager).toString()
        }.getOrDefault(name)

        companion object {
            suspend fun open(context: Context, date: LocalDate) = Reader(context, date).apply {
                granted = client.permissionController.getGrantedPermissions()
            }
        }
    }

    private fun exerciseName(type: Int) = when (type) {
        ExerciseSessionRecord.EXERCISE_TYPE_WALKING -> "Walk"
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING -> "Run"
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING -> "Bike ride"
        ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING -> "Strength training"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL -> "Pool swim"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER -> "Open-water swim"
        ExerciseSessionRecord.EXERCISE_TYPE_YOGA -> "Yoga"
        else -> "Workout"
    }

    private fun permission(record: KClass<out Record>) = HealthPermission.getReadPermission(record)
    private fun number(value: Number) = NumberFormat.getIntegerInstance().format(value)
    private fun decimal(value: Double) = NumberFormat.getNumberInstance().apply { maximumFractionDigits = 1 }.format(value)
}
