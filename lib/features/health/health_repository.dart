/// The IO half of the Health feature: turns the pure aggregation in
/// `health_aggregate.dart` into repository methods over the DAO and `date.dart`,
/// and writes manual readings (PORT of the read paths in `health.ts` plus the
/// `logHealth` server action).
library;

import '../../core/date.dart';
import '../../core/ids.dart';
import '../../core/metrics.dart';
import '../../data/db/models/health_metric.dart';
import '../../data/services.dart';
import 'health_aggregate.dart';

class HealthRepository {
  HealthRepository(this._services);
  final Services _services;

  /// Latest value per metric for today, with the most-recent-reading fallback.
  Future<List<HealthSummary>> todaySummary(String userId, String tz) async {
    final range = dayRange(tz);
    final today = await _services.health.todayOrdered(userId, range.start, range.end);
    final fallback = today.isEmpty
        ? await _services.health.recent(userId, limit: 40)
        : const <HealthMetricRow>[];
    return computeTodaySummary(today, fallback);
  }

  /// The 30-day breakdown that powers the metric cards and charts.
  Future<HealthWindow> metricWindow(String userId, String tz, {int days = 30}) async {
    final range = recentRange(tz, days);
    final rows = await _services.health.inRange(userId, range.start, range.end);
    return computeMetricWindow(rows, tz, days: days);
  }

  /// Writes the non-blank fields of the manual log form. Every reading is stamped
  /// at local noon (`noonOnDate`) and upserted on `(userId, metric, recordedAt,
  /// source)`, so re-logging the same day overwrites rather than duplicating.
  Future<HealthLogResult> logManual({
    required String userId,
    required String tz,
    required String dateISO,
    required Map<String, String> fields,
  }) async {
    if (!isValidISODate(dateISO)) {
      return const HealthLogResult.failure('Pick a valid date.');
    }
    // Can't log a day that hasn't started in the user's timezone.
    if (dateISO.compareTo(isoDate(tz)) > 0) {
      return const HealthLogResult.failure('That date is in the future.');
    }
    final recordedAt = noonOnDate(tz, dateISO);
    if (recordedAt == null) {
      return const HealthLogResult.failure('Pick a valid date.');
    }

    final toWrite = <HealthMetricRow>[];
    for (final entry in fields.entries) {
      if (entry.value.trim().isEmpty) continue;
      final metric = canonicalMetric(entry.key);
      if (metric == null) continue;

      final reading = parseReading(entry.value);
      if (reading.error != null) {
        return HealthLogResult.failure('${labelFor(metric)}: ${reading.error}');
      }

      toWrite.add(HealthMetricRow(
        id: newId(),
        userId: userId,
        metric: metric,
        value: reading.value!,
        unit: metricUnits[metric] ?? '',
        recordedAt: recordedAt,
        source: 'manual',
      ));
    }

    if (toWrite.isEmpty) {
      return const HealthLogResult.failure('Enter at least one reading.');
    }

    await _services.health.upsertAll(toWrite);
    return HealthLogResult.success(toWrite.length);
  }
}

/// Outcome of a manual log: a count on success, a message on failure.
class HealthLogResult {
  const HealthLogResult.success(this.count) : error = null;
  const HealthLogResult.failure(this.error) : count = 0;

  final int count;
  final String? error;

  bool get ok => error == null;
}
