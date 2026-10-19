/// The read/write half of Notes for the current user. Pure REST lives in
/// `google/notes.dart`; this layer owns what the web app kept in its server
/// action: the Drive-scope pre-check, the per-user notes folder id (a provisioned
/// Settings field), and cache invalidation. The token is owned by the injected
/// [GoogleClient].
///
/// The `drive.file` scope is optional in the sense that a user could have an older
/// grant without it, so we check the stored `account.scope` before touching Drive
/// and surface [NotesLoad.needsConsent] rather than letting the API 403.
library;

import '../../data/cache.dart';
import '../../data/services.dart';
import '../../google/notes.dart';
import '../auth/session.dart';

/// Outcome of a notes load: the notes, or a reason the list can't be shown yet.
class NotesLoad {
  const NotesLoad({
    this.notes = const [],
    this.needsConsent = false,
    this.needsFolder = false,
  });

  final List<Note> notes;

  /// The Drive scope hasn't been granted — the user must re-run consent.
  final bool needsConsent;

  /// The scope is granted but no notes folder has been provisioned yet.
  final bool needsFolder;
}

class NotesRepository {
  NotesRepository(this._services, this._session);

  final Services _services;
  final SessionController _session;
  late final NotesApi _api = NotesApi(_services.google);

  String? get _folderId {
    final id = _session.settings?.notesFolderId;
    return (id == null || id.isEmpty) ? null : id;
  }

  bool get hasFolder => _folderId != null;

  /// True when the stored grant includes a Drive scope (`drive.file` or `drive`).
  /// oauth.dart has no `grantedApis`, so the check lives here against the raw
  /// space-separated scope string persisted on the account.
  Future<bool> hasDriveScope() async {
    final userId = _session.user?.id;
    if (userId == null) return false;
    final account = await _services.accounts.forUser(userId);
    final scope = account?.scope ?? '';
    return scope.split(RegExp(r'\s+')).any((s) => s.contains('/auth/drive'));
  }

  /// Reads the notes, gating on scope then folder. Throws [GoogleApiException] on
  /// a genuine API failure — the provider maps that to an error/reconnect state.
  Future<NotesLoad> load() async {
    if (!await hasDriveScope()) return const NotesLoad(needsConsent: true);
    final folderId = _folderId;
    if (folderId == null) return const NotesLoad(needsFolder: true);
    final notes = await _api.listNotes(folderId);
    return NotesLoad(notes: notes);
  }

  /// Creates the notes folder if missing, stores its id on Settings, and refreshes
  /// the session so [hasFolder] flips. Idempotent; returns the folder id.
  Future<String> ensureFolder() async {
    final existing = _folderId;
    if (existing != null) return existing;

    final userId = _session.user?.id;
    if (userId == null) {
      throw const NotesException('You need to be signed in to create the notes folder.');
    }

    final id = await _api.createNotesFolder();
    final current = await _services.settings.ensureForUser(userId);
    await _services.settings.upsert(
      current.copyWith(notesFolderId: id, updatedAt: DateTime.now().toUtc()),
    );
    await _session.reloadSettings();
    return id;
  }

  Future<Note> createNote(NoteInput input) async {
    final folderId = await ensureFolder();
    final note = await _api.createNote(folderId, input);
    await _invalidate();
    return note;
  }

  Future<Note> updateNote(String id, NoteInput input) async {
    final note = await _api.updateNote(id, input);
    await _invalidate();
    return note;
  }

  Future<void> trashNote(String id) async {
    await _api.trashNote(id);
    await _invalidate();
  }

  Future<void> _invalidate() async {
    final userId = _session.user?.id;
    if (userId == null) return;
    await _services.cache.invalidate(CacheKey.notes(userId));
  }
}
