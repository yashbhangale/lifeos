import 'package:sqflite/sqflite.dart';

import '../models/account.dart';

/// The non-secret half of the OAuth account (expiry + granted scope). Tokens are
/// in `flutter_secure_storage`, never here.
class AccountDao {
  AccountDao(this.db);
  final Database db;

  Future<AccountRow?> forUser(String userId) async {
    final rows =
        await db.query('accounts', where: 'user_id = ?', whereArgs: [userId], limit: 1);
    return rows.isEmpty ? null : AccountRow.fromMap(rows.first);
  }

  Future<void> upsert(AccountRow account) async {
    await db.insert('accounts', account.toMap(), conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<void> deleteForUser(String userId) async {
    await db.delete('accounts', where: 'user_id = ?', whereArgs: [userId]);
  }
}
