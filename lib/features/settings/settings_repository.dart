/// The write half of Settings (PORT of `src/actions/settings.ts`). Covers the
/// local fields — general prefs (timezone, theme) and the AI provider config
/// (provider, model, base URL, key) — and, as of P4, the Google-derived source
/// fields via [saveSources] (`calendarIds`, `taskListId`). The provisioned ids
/// (`journalDocId`, `notesFolderId`) are written by the feature repositories on
/// demand, so they're deliberately left untouched here (the copyWith sentinel
/// preserves them).
///
/// The AI **key** is the one secret here: it goes to `flutter_secure_storage`,
/// never the settings row. A blank key field means "leave the stored key alone"
/// — only [clearAIKey] removes it, mirroring the web's `clearAIKey` action.
library;

import '../../core/constants.dart';
import '../../core/date.dart';
import '../../data/cache.dart';
import '../../data/db/models/settings.dart';
import '../../data/services.dart';
import '../auth/session.dart';

/// The provider ids the settings form offers. `''` means "none / fall back to
/// defaults" and is persisted as `null` (matches `z.enum(["", "gemini",
/// "openai-compatible"])` and `aiProvider || null`).
const List<String> kAiProviders = ['', 'gemini', 'openai-compatible'];

String aiProviderLabel(String id) => switch (id) {
      'gemini' => 'Google Gemini',
      'openai-compatible' => 'OpenAI-compatible',
      _ => 'None',
    };

class SettingsRepository {
  SettingsRepository(this._services, this._session);

  final Services _services;
  final SessionController _session;

  SettingsRow? get _settings => _session.settings;

  /// General preferences. Returns an error message on failure, null on success
  /// (after busting the tz-dependent caches and reloading the session).
  Future<String?> saveGeneral({required String timezone, required String theme}) async {
    final settings = _settings;
    final user = _session.user;
    if (settings == null || user == null) return 'Not signed in.';

    final tz = timezone.trim();
    if (tz.isEmpty) return 'Pick a timezone.';
    // `safeTimezone` echoes the name back only if the tz database knows it.
    if (safeTimezone(tz) != tz) return "That timezone isn't recognised.";

    await _services.settings.upsert(settings.copyWith(
      timezone: tz,
      theme: theme,
      updatedAt: DateTime.now().toUtc(),
    ));

    // Day boundaries and calendar selection feed cached reads. No-op until P4
    // populates these keys, but keeps a later tz change from serving stale days.
    await Future.wait([
      _services.cache.invalidate('calendar:${user.id}'),
      _services.cache.invalidate(CacheKey.upcoming(user.id)),
      _services.cache.invalidate(CacheKey.tasks(user.id)),
    ]);

    await _session.reloadSettings();
    return null;
  }

  /// The Google-derived source selection: which calendars feed the day/upcoming
  /// views and which task list backs the Tasks tab. Ported from the web's
  /// `saveSources`. [calendarIds] is persisted as a comma-separated string (an
  /// emptied field falls back to the primary calendar so the day view is never
  /// starved); [taskListId] is nullable — blank clears it, meaning "the account's
  /// default list".
  ///
  /// The provisioned ids (`journalDocId`, `notesFolderId`) are left untouched:
  /// the copyWith sentinel preserves any field we don't name here.
  Future<String?> saveSources({
    required String calendarIds,
    required String? taskListId,
  }) async {
    final settings = _settings;
    final user = _session.user;
    if (settings == null || user == null) return 'Not signed in.';

    // Trim, drop blanks, dedupe (order-preserving).
    final ids = <String>[];
    for (final raw in calendarIds.split(',')) {
      final id = raw.trim();
      if (id.isNotEmpty && !ids.contains(id)) ids.add(id);
    }
    final calendars = ids.isEmpty ? kDefaultCalendarIds : ids.join(',');

    final trimmedList = taskListId?.trim();
    final listId = (trimmedList == null || trimmedList.isEmpty) ? null : trimmedList;

    await _services.settings.upsert(settings.copyWith(
      calendarIds: calendars,
      taskListId: listId, // explicit null clears → account's default list
      updatedAt: DateTime.now().toUtc(),
    ));

    // The selection drives the per-day calendar reads, the upcoming agenda and
    // the tasks list. The raw calendar-list / task-lists caches don't depend on
    // it, so they're left alone.
    await Future.wait([
      _services.cache.invalidate('calendar:${user.id}'),
      _services.cache.invalidate(CacheKey.upcoming(user.id)),
      _services.cache.invalidate(CacheKey.tasks(user.id)),
    ]);

    await _session.reloadSettings();
    return null;
  }

  /// AI provider config. On device there's no `AI_BASE_URL` env fallback, so the
  /// rule reduces to: an OpenAI-compatible provider needs a base URL.
  Future<String?> saveAI({
    required String provider,
    required String model,
    required String baseUrl,
    required String apiKey,
  }) async {
    final settings = _settings;
    final user = _session.user;
    if (settings == null || user == null) return 'Not signed in.';

    final p = provider.trim();
    final m = model.trim();
    final b = baseUrl.trim();
    final k = apiKey.trim();

    if (p == 'openai-compatible' && b.isEmpty) {
      return 'An OpenAI-compatible provider needs a base URL.';
    }

    await _services.settings.upsert(settings.copyWith(
      aiProvider: p.isEmpty ? null : p,
      aiModel: m.isEmpty ? null : m,
      aiBaseUrl: b.isEmpty ? null : b,
      updatedAt: DateTime.now().toUtc(),
    ));

    // Empty field ⇒ keep the existing key; the form never renders it back.
    if (k.isNotEmpty) {
      await _services.secure.setAiApiKey(k);
    }

    await _services.cache.invalidate('insight:${user.id}');
    await _session.reloadSettings();
    return null;
  }

  /// Deliberately removes the stored AI key.
  Future<void> clearAIKey() => _services.secure.setAiApiKey(null);

  /// Whether a key is currently stored (drives the "key saved" indicator).
  Future<bool> hasAIKey() async {
    final key = await _services.secure.aiApiKey();
    return key != null && key.isNotEmpty;
  }
}
