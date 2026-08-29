import '../converters.dart';

/// Mirrors Prisma `HealthMetric`. The `UNIQUE(user_id, metric, recorded_at,
/// source)` constraint plus an upsert makes re-logging a day idempotent — the
/// whole duplicate-handling strategy. Readings are stamped at local noon (see
/// `noonOnDate`) so a same-day re-log overwrites rather than adding a row.
class HealthMetricRow {
  const HealthMetricRow({
    required this.id,
    required this.userId,
    required this.metric,
    required this.value,
    required this.unit,
    required this.recordedAt,
    this.source = 'manual',
  });

  final String id;
  final String userId;
  final String metric;
  final double value;
  final String unit;
  final DateTime recordedAt;
  final String source; // manual | health_connect | google_health | ...

  Map<String, Object?> toMap() => {
        'id': id,
        'user_id': userId,
        'metric': metric,
        'value': value,
        'unit': unit,
        'recorded_at': dateToMillis(recordedAt),
        'source': source,
      };

  factory HealthMetricRow.fromMap(Map<String, Object?> m) => HealthMetricRow(
        id: m['id'] as String,
        userId: m['user_id'] as String,
        metric: m['metric'] as String,
        value: (m['value'] as num).toDouble(),
        unit: m['unit'] as String,
        recordedAt: millisToDateReq(m['recorded_at']),
        source: m['source'] as String,
      );
}
