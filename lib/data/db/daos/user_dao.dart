import 'package:sqflite/sqflite.dart';

import '../models/user.dart';

/// CRUD for the single `users` row.
class UserDao {
  UserDao(this.db);
  final Database db;

  /// The current signed-in user (single-user app), or null.
  Future<UserRow?> current() async {
    final rows = await db.query('users', limit: 1);
    return rows.isEmpty ? null : UserRow.fromMap(rows.first);
  }

  Future<UserRow?> byGoogleSub(String sub) async {
    final rows = await db.query('users', where: 'google_sub = ?', whereArgs: [sub], limit: 1);
    return rows.isEmpty ? null : UserRow.fromMap(rows.first);
  }

  Future<void> upsert(UserRow user) async {
    await db.insert('users', user.toMap(), conflictAlgorithm: ConflictAlgorithm.replace);
  }

  /// Removes every user (and, by cascade, all their data). Used on disconnect.
  Future<void> deleteAll() async {
    await db.delete('users');
  }
}
