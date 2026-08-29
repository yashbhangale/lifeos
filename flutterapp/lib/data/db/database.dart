/// sqflite database: open, schema creation, and migrations.
///
/// The schema mirrors `prisma/schema.prisma`. `DateTime` columns are INTEGER
/// epoch-millis (UTC). cuid ids become UUID v4 strings. Foreign keys are enabled
/// per-connection (SQLite defaults them off).
library;

import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

class AppDatabase {
  AppDatabase._();
  static final AppDatabase instance = AppDatabase._();

  static const _fileName = 'lifeos.db';
  static const _version = 1;

  Database? _db;

  Future<Database> get database async => _db ??= await _open();

  Future<Database> _open() async {
    final dir = await getDatabasesPath();
    final path = p.join(dir, _fileName);
    return openDatabase(
      path,
      version: _version,
      onConfigure: _onConfigure,
      onCreate: _onCreate,
      onUpgrade: _onUpgrade,
    );
  }

  Future<void> _onConfigure(Database db) async {
    await db.execute('PRAGMA foreign_keys = ON');
  }

  Future<void> _onCreate(Database db, int version) async {
    final batch = db.batch();
    for (final stmt in _schema) {
      batch.execute(stmt);
    }
    await batch.commit(noResult: true);
  }

  /// No migrations yet — v1 is the initial schema. New versions append here.
  Future<void> _onUpgrade(Database db, int oldVersion, int newVersion) async {}

  /// Test/reset hook: close the handle so the next `database` call reopens.
  Future<void> close() async {
    await _db?.close();
    _db = null;
  }
}

const List<String> _schema = [
  '''
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    google_sub TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    name TEXT,
    image TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
  ''',
  '''
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    scope TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  )
  ''',
  '''
  CREATE TABLE settings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    theme TEXT NOT NULL DEFAULT 'system',
    journal_doc_id TEXT,
    notes_folder_id TEXT,
    health_sheet_id TEXT,
    health_sheet_range TEXT NOT NULL DEFAULT 'Sheet1!A:E',
    calendar_ids TEXT NOT NULL DEFAULT 'primary',
    task_list_id TEXT,
    ai_provider TEXT,
    ai_model TEXT,
    ai_base_url TEXT,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  )
  ''',
  '''
  CREATE TABLE goals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    category TEXT NOT NULL DEFAULT 'personal',
    target_date INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    progress INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  )
  ''',
  'CREATE INDEX idx_goals_user_status ON goals (user_id, status)',
  '''
  CREATE TABLE health_metrics (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    metric TEXT NOT NULL,
    value REAL NOT NULL,
    unit TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    UNIQUE (user_id, metric, recorded_at, source),
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  )
  ''',
  'CREATE INDEX idx_health_user_metric_recorded ON health_metrics (user_id, metric, recorded_at)',
  '''
  CREATE TABLE ai_conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT 'New chat',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  )
  ''',
  'CREATE INDEX idx_conv_user_updated ON ai_conversations (user_id, updated_at)',
  '''
  CREATE TABLE ai_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES ai_conversations (id) ON DELETE CASCADE
  )
  ''',
  'CREATE INDEX idx_msg_conv_created ON ai_messages (conversation_id, created_at)',
  '''
  CREATE TABLE cache (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )
  ''',
  'CREATE INDEX idx_cache_expires ON cache (expires_at)',
];
