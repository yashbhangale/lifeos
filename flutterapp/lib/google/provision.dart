/// First-sign-in provisioning of the Google-side resources this app owns: the
/// journal Google Doc and the Drive notes folder. PORT of `src/lib/provision.ts`.
///
/// Kept dependency-light — a [SettingsDao] plus a [GoogleClient], not the whole
/// `Services` — so the auth flow can call it directly. **Idempotent**: each
/// resource is created only when its id is missing, so a repeated sign-in, or a
/// retry after a partial failure, fills in only what's absent. **Never throws**:
/// a failure is returned, not raised, so a successful sign-in never turns into an
/// error and the Journal / Notes pages can offer to create the resource on demand.
library;

import '../data/db/daos/settings_dao.dart';
import 'client.dart';
import 'docs.dart';
import 'notes.dart';

/// The journal document's title. Must stay stable: it's what the user sees in
/// Google Docs, and the string a lost id would be re-found by.
const String kJournalTitle = 'Personal OS — Journal';

/// The ids created this run (null when already present or on failure) plus the
/// first error encountered. Mirrors the web's `Provisioned` shape.
class Provisioned {
  const Provisioned({this.journalDocId, this.notesFolderId, this.error});
  final String? journalDocId;
  final String? notesFolderId;
  final String? error;
}

/// Ensures the journal doc and notes folder exist for [userId], writing each new
/// id back to the settings row as it's created. Threads the freshly-read row
/// through both writes so the second `upsert` can't clobber the first-written id.
Future<Provisioned> provisionGoogleResources({
  required SettingsDao settings,
  required GoogleClient client,
  required String userId,
}) async {
  final initial = await settings.forUser(userId);
  // `ensureForUser` runs before this in the sign-in flow, so a null row means the
  // user vanished mid-flow — nothing to provision against.
  if (initial == null) return const Provisioned();
  // A non-nullable handle: assigning inside the `try` blocks below would otherwise
  // demote a nullable `current` back to `SettingsRow?` after the first try.
  var current = initial;

  String? journalDocId;
  String? notesFolderId;
  String? error;

  // Both branches fold into one `error`; keep the FIRST — a later failure is
  // often a knock-on of the first (e.g. the same just-revoked scope).
  void record(Object err, String fallback) {
    error ??= _messageOf(err, fallback);
  }

  bool blank(String? value) => value == null || value.isEmpty;

  if (blank(current.journalDocId)) {
    try {
      final id = await DocsApi(client).createDocument(kJournalTitle);
      current = current.copyWith(journalDocId: id, updatedAt: DateTime.now().toUtc());
      await settings.upsert(current);
      journalDocId = id;
    } catch (err) {
      record(err, "Couldn't create your journal document.");
    }
  }

  if (blank(current.notesFolderId)) {
    try {
      final id = await NotesApi(client).createNotesFolder();
      current = current.copyWith(notesFolderId: id, updatedAt: DateTime.now().toUtc());
      await settings.upsert(current);
      notesFolderId = id;
    } catch (err) {
      record(err, "Couldn't create your notes folder.");
    }
  }

  return Provisioned(
    journalDocId: journalDocId,
    notesFolderId: notesFolderId,
    error: error,
  );
}

/// The user-facing message from a known provisioning failure, else [fallback].
String _messageOf(Object err, String fallback) {
  if (err is GoogleApiException) return err.message;
  if (err is JournalWriteException) return err.message;
  if (err is NotesException) return err.message;
  return fallback;
}
