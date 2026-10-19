/// The read/write half of Journal for the current user. Pure REST + parsing live
/// in `google/docs.dart`; this layer owns the per-user journal document id (a
/// provisioned Settings field), create-or-append routing, and cache invalidation.
/// The token is owned by the injected [GoogleClient].
///
/// Every write path is insert-only — see the header of `google/docs.dart`. This
/// layer never asks the API to delete or replace anything.
library;

import '../../data/cache.dart';
import '../../data/services.dart';
import '../../google/docs.dart';
import '../../google/provision.dart' show kJournalTitle;
import '../auth/session.dart';

class JournalRepository {
  JournalRepository(this._services, this._session);

  final Services _services;
  final SessionController _session;
  late final DocsApi _api = DocsApi(_services.google);

  String? get _docId {
    final id = _session.settings?.journalDocId;
    return (id == null || id.isEmpty) ? null : id;
  }

  /// True once a journal document has been provisioned for this user.
  bool get hasDoc => _docId != null;

  /// Reads and parses the whole journal. Caller must check [hasDoc] first.
  Future<Journal> fetch() async {
    final id = _docId;
    if (id == null) {
      throw const JournalWriteException('No journal document yet.');
    }
    return _api.fetchJournal(id);
  }

  /// Creates the journal document if it doesn't exist, stores its id on Settings,
  /// and refreshes the session so [hasDoc] flips. Idempotent.
  Future<void> ensureDoc() async {
    if (hasDoc) return;
    final userId = _session.user?.id;
    if (userId == null) return;

    final id = await _api.createDocument(kJournalTitle);

    final current = await _services.settings.ensureForUser(userId);
    await _services.settings.upsert(
      current.copyWith(journalDocId: id, updatedAt: DateTime.now().toUtc()),
    );
    await _session.reloadSettings();
  }

  /// Adds an entry: appends to the matching heading if one exists, else writes a
  /// whole new entry at the document's newest end. Indices are re-read inside the
  /// API on every write, so acting on a freshly-fetched journal is safe.
  Future<void> addEntry(String heading, String body) async {
    final id = _docId;
    if (id == null) {
      throw const JournalWriteException('No journal document yet.');
    }
    final journal = await _api.fetchJournal(id);
    if (hasEntry(journal, heading)) {
      await _api.appendToJournalEntry(id, heading, body);
    } else {
      await _api.appendJournalEntry(id, heading, body);
    }
    await _invalidate();
  }

  /// Appends text to an existing entry, found by exact heading.
  Future<void> appendToEntry(String heading, String text) async {
    final id = _docId;
    if (id == null) {
      throw const JournalWriteException('No journal document yet.');
    }
    await _api.appendToJournalEntry(id, heading, text);
    await _invalidate();
  }

  Future<void> _invalidate() async {
    final userId = _session.user?.id;
    if (userId == null) return;
    await _services.cache.invalidate(CacheKey.journal(userId));
  }
}
