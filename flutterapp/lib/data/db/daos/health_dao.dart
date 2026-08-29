import 'package:sqflite/sqflite.dart';

import '../converters.dart';
import '../models/health_metric.dart';

/// Reads and idempotent writes for `health_metrics`.
class HealthDao {
  HealthDao(this.db);
  final Database db;

  /// Insert-or-update on the `(user_id, metric, recorded_at, source)` unique key.
  ///
  /// Uses `ON CONFLICT DO UPDATE` (not sqflite's row-replacing upsert) so the
  /// existing row's `id` is preserved and only `value`/`unit` change — exactly
  /// the web app's `update: { value, unit }`.
  Future<void> upsert(HealthMetricRow row) async {
    await db.rawInsert(
      '''
      INSERT INTO health_metrics (id, user_id, metric, value, unit, recorded_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, metric, recorded_at, source)
      DO UPDATE SET value = excluded.value, unit = excluded.unit
      ''',
      [
        row.id,
        row.userId,
        row.metric,
        row.value,
        row.unit,
        dateToMillis(row.recordedAt),
        row.source,
      ],
    );
  }

  Future<void> upsertAll(List<HealthMetricRow> rows) async {
    final batch = db.batch();
    for (final row in rows) {
      batch.rawInsert(
        '''
        INSERT INTO health_metrics (id, user_id, metric, value, unit, recorded_at, source)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, metric, recorded_at, source)
        DO UPDATE SET value = excluded.value, unit = excluded.unit
        ''',
        [
          row.id,
          row.userId,
          row.metric,
          row.value,
          row.unit,
          dateToMillis(row.recordedAt),
          row.source,
        ],
      );
    }
    await batch.commit(noResult: true);
  }

  /// Rows in the half-open instant range `[start, end)`, oldest first.
  Future<List<HealthMetricRow>> inRange(String userId, DateTime start, DateTime end) async {
    final rows = await db.query(
      'health_metrics',
      where: 'user_id = ? AND recorded_at >= ? AND recorded_at < ?',
      whereArgs: [userId, dateToMillis(start), dateToMillis(end)],
      orderBy: 'recorded_at ASC',
    );
    return rows.map(HealthMetricRow.fromMap).toList();
  }

  /// Today's rows, ordered so the highest-precedence source per metric wins the
  /// tie at local-noon (`recorded_at DESC, source DESC`). The caller applies the
  /// explicit source-precedence rank; this ordering only matches the web query.
  Future<List<HealthMetricRow>> todayOrdered(String userId, DateTime start, DateTime end) async {
    final rows = await db.query(
      'health_metrics',
      where: 'user_id = ? AND recorded_at >= ? AND recorded_at < ?',
      whereArgs: [userId, dateToMillis(start), dateToMillis(end)],
      orderBy: 'recorded_at DESC, source DESC',
    );
    return rows.map(HealthMetricRow.fromMap).toList();
  }

  /// Most recent rows regardless of day — the "nothing logged today" fallback.
  Future<List<HealthMetricRow>> recent(String userId, {int limit = 40}) async {
    final rows = await db.query(
      'health_metrics',
      where: 'user_id = ?',
      whereArgs: [userId],
      orderBy: 'recorded_at DESC, source DESC',
      limit: limit,
    );
    return rows.map(HealthMetricRow.fromMap).toList();
  }
}
