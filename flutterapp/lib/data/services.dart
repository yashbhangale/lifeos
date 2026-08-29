/// Dependency container. Opens the database once and constructs the DAOs, cache,
/// secure store and Google client that the rest of the app reads through
/// `Provider`. Built in `main()` before `runApp`.
library;

import 'package:sqflite/sqflite.dart';

import 'cache.dart';
import 'db/daos/account_dao.dart';
import 'db/daos/ai_dao.dart';
import 'db/daos/goal_dao.dart';
import 'db/daos/health_dao.dart';
import 'db/daos/settings_dao.dart';
import 'db/daos/user_dao.dart';
import 'db/database.dart';
import 'secure_store.dart';
import '../google/client.dart';

class Services {
  Services({
    required this.db,
    required this.secure,
    required this.users,
    required this.accounts,
    required this.settings,
    required this.goals,
    required this.health,
    required this.ai,
    required this.cache,
    required this.google,
  });

  final Database db;
  final SecureStore secure;
  final UserDao users;
  final AccountDao accounts;
  final SettingsDao settings;
  final GoalDao goals;
  final HealthDao health;
  final AiDao ai;
  final Cache cache;
  final GoogleClient google;

  static Future<Services> boot() async {
    final db = await AppDatabase.instance.database;
    final secure = SecureStore();
    final users = UserDao(db);
    final accounts = AccountDao(db);

    return Services(
      db: db,
      secure: secure,
      users: users,
      accounts: accounts,
      settings: SettingsDao(db),
      goals: GoalDao(db),
      health: HealthDao(db),
      ai: AiDao(db),
      cache: Cache(db),
      google: GoogleClient(secure: secure, accounts: accounts, users: users),
    );
  }
}
