/// Dead-simple TTL cache backed by the SQLite `cache` table.
///
/// PORT of `src/lib/cache.ts`. The dashboard reads from four Google APIs;
/// without this every load hits Google again — slow, and a fast route to rate
/// limits.
///
/// Values are stored as **strings**. Callers cache the raw JSON response body
/// and parse on read (see [cachedJson]); `DateTime` never touches the cache
/// undecorated, which is the on-device version of the web app's `JSON.parse`.
library;

import 'dart:convert';

import 'package:sqflite/sqflite.dart';

class Cache {
  Cache(this.db);
  final Database db;

  int get _now => DateTime.now().toUtc().millisecondsSinceEpoch;

  /// Returns the cached string for `key`, producing and storing it on a miss.
  Future<String> cachedString(
    String key,
    int ttlSeconds,
    Future<String> Function() produce,
  ) async {
    final hit = await db.query('cache', where: 'key = ?', whereArgs: [key], limit: 1);
    if (hit.isNotEmpty && (hit.first['expires_at'] as int) > _now) {
      return hit.first['value'] as String;
    }
    final value = await produce();
    await putString(key, ttlSeconds, value);
    return value;
  }

  /// Typed convenience over [cachedString]: encode on write, decode on read.
  /// `fromJson` receives the decoded JSON (`Map`, `List`, etc.).
  Future<T> cachedJson<T>(
    String key,
    int ttlSeconds,
    Future<T> Function() produce, {
    required Object? Function(T value) toJson,
    required T Function(Object? json) fromJson,
  }) async {
    final raw = await cachedString(key, ttlSeconds, () async {
      final produced = await produce();
      return jsonEncode(toJson(produced));
    });
    return fromJson(jsonDecode(raw));
  }

  /// Write an entry outright, replacing whatever was there and resetting the TTL.
  Future<void> putString(String key, int ttlSeconds, String value) async {
    await db.insert(
      'cache',
      {'key': key, 'value': value, 'expires_at': _now + ttlSeconds * 1000},
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  /// Read a cache entry without producing one. Null if missing or expired.
  Future<String?> peekString(String key) async {
    final hit = await db.query('cache', where: 'key = ?', whereArgs: [key], limit: 1);
    if (hit.isEmpty || (hit.first['expires_at'] as int) <= _now) return null;
    return hit.first['value'] as String;
  }

  Future<T?> peekJson<T>(String key, T Function(Object? json) fromJson) async {
    final raw = await peekString(key);
    if (raw == null) return null;
    try {
      return fromJson(jsonDecode(raw));
    } catch (_) {
      return null;
    }
  }

  /// Drop cache entries whose key starts with `prefix` — used by manual refresh.
  Future<void> invalidate(String prefix) async {
    final escaped =
        prefix.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
    await db.delete('cache', where: "key LIKE ? ESCAPE '\\'", whereArgs: ['$escaped%']);
  }

  /// Opportunistic cleanup of expired rows.
  Future<void> pruneExpired() async {
    await db.delete('cache', where: 'expires_at < ?', whereArgs: [_now]);
  }
}

/// Cache key builders — ported from `cacheKey` in `cache.ts`.
class CacheKey {
  const CacheKey._();

  static String calendar(String userId, String day) => 'calendar:$userId:$day';
  static String upcoming(String userId) => 'calendar-upcoming:$userId';
  static String calendars(String userId) => 'calendar-list:$userId';
  static String tasks(String userId) => 'tasks:$userId';
  static String taskLists(String userId) => 'task-lists:$userId';
  static String journal(String userId) => 'journal:$userId';
  static String health(String userId, String day) => 'health:$userId:$day';

  /// Not a cached value — a "last pulled at" marker for the background sync.
  static String healthSync(String userId) => 'health-sync:$userId';
  static String notes(String userId) => 'notes:$userId';

  /// One note's body, keyed by Drive's `modifiedTime` so an edit yields a new
  /// key and the stale row is simply never read. Kept outside the `notes:`
  /// prefix so invalidating the list doesn't throw away every body with it.
  static String noteBody(String userId, String fileId, String modifiedTime) =>
      'note-body:$userId:$fileId:$modifiedTime';

  static String insight(String userId, String day) => 'insight:$userId:$day';
}

/// TTLs in seconds — ported from `TTL` in `cache.ts`.
class Ttl {
  const Ttl._();

  static const int calendar = 300;
  static const int tasks = 120;
  static const int journal = 900;
  static const int health = 600;
  static const int notes = 300;
  static const int noteBody = 60 * 60 * 24;
  static const int healthSync = 60 * 60 * 3;
  static const int insight = 60 * 60 * 6;
  static const int containers = 1800;
}
