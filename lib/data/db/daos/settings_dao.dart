import 'package:sqflite/sqflite.dart';

import '../../../core/ids.dart';
import '../models/settings.dart';

/// CRUD for the per-user `settings` row.
class SettingsDao {
  SettingsDao(this.db);
  final Database db;

  Future<SettingsRow?> forUser(String userId) async {
    final rows =
        await db.query('settings', where: 'user_id = ?', whereArgs: [userId], limit: 1);
    return rows.isEmpty ? null : SettingsRow.fromMap(rows.first);
  }

  /// Returns the user's settings, creating a default row on first access.
  Future<SettingsRow> ensureForUser(String userId) async {
    final existing = await forUser(userId);
    if (existing != null) return existing;
    final row = SettingsRow(id: newId(), userId: userId, updatedAt: DateTime.now().toUtc());
    await upsert(row);
    return row;
  }

  Future<void> upsert(SettingsRow settings) async {
    await db.insert('settings', settings.toMap(), conflictAlgorithm: ConflictAlgorithm.replace);
  }
}
