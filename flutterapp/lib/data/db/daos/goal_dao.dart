import 'package:sqflite/sqflite.dart';

import '../models/goal.dart';

/// CRUD and ordered queries for `goals`.
class GoalDao {
  GoalDao(this.db);
  final Database db;

  /// Active goals, in the web app's order: least-progressed first, then soonest
  /// target date (undated first, SQLite's NULLs-first ASC), then manual order.
  Future<List<GoalRow>> active(String userId, {int? limit}) async {
    final rows = await db.query(
      'goals',
      where: 'user_id = ? AND status = ?',
      whereArgs: [userId, 'active'],
      orderBy: 'progress ASC, target_date ASC, sort_order ASC',
      limit: limit,
    );
    return rows.map(GoalRow.fromMap).toList();
  }

  /// Completed goals, most recently updated first (mirrors `completedGoals`).
  Future<List<GoalRow>> completed(String userId) async {
    final rows = await db.query(
      'goals',
      where: 'user_id = ? AND status = ?',
      whereArgs: [userId, 'completed'],
      orderBy: 'updated_at DESC',
    );
    return rows.map(GoalRow.fromMap).toList();
  }

  /// Every goal for the user, newest activity first.
  Future<List<GoalRow>> all(String userId) async {
    final rows = await db.query(
      'goals',
      where: 'user_id = ?',
      whereArgs: [userId],
      orderBy: 'status ASC, progress ASC, target_date ASC, sort_order ASC',
    );
    return rows.map(GoalRow.fromMap).toList();
  }

  Future<GoalRow?> byId(String id, String userId) async {
    final rows = await db.query(
      'goals',
      where: 'id = ? AND user_id = ?',
      whereArgs: [id, userId],
      limit: 1,
    );
    return rows.isEmpty ? null : GoalRow.fromMap(rows.first);
  }

  Future<void> upsert(GoalRow goal) async {
    await db.insert('goals', goal.toMap(), conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<void> delete(String id, String userId) async {
    await db.delete('goals', where: 'id = ? AND user_id = ?', whereArgs: [id, userId]);
  }

  /// Highest `sort_order` in use, or -1 if the user has no goals — so a new goal
  /// gets `max + 1` and lands at the end (matches `goals.ts`).
  Future<int> maxSortOrder(String userId) async {
    final rows = await db.rawQuery(
      'SELECT MAX(sort_order) AS m FROM goals WHERE user_id = ?',
      [userId],
    );
    final m = rows.first['m'];
    return m == null ? -1 : m as int;
  }
}
