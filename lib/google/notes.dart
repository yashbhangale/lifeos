/// Google Drive notes wrapper. PORT of `src/lib/google/notes.ts`.
///
/// One **Google Doc per note**, in a folder this app creates. Content moves as
/// `text/plain` in both directions (multipart upload to write, `files.export` to
/// read) — never `text/markdown`, which would run Google's converter over the
/// body and turn checklist lines into real Doc checkboxes a plain-text export
/// can't round-trip. Delete is a move to **Drive's trash**, never `files.delete`.
///
/// Differences from the web source, all mechanical:
///   * `userId` dropped — the [GoogleClient] owns the token.
///   * The scope pre-check (`requireDrive`/`notesConnection`) and the body cache
///     move to the repository; here a refused scope simply surfaces as a
///     `GoogleApiException(needsReconnect)` from the client on 401/403.
library;

import 'dart:convert';

import '../core/constants.dart';
import 'client.dart';

const String _docMime = 'application/vnd.google-apps.document';
const String _folderMime = 'application/vnd.google-apps.folder';

/// Metadata read off every note file.
const String _fields = 'id,name,createdTime,modifiedTime,webViewLink,appProperties';
const String _listFields = 'nextPageToken,files($_fields)';

/// Prose vs checklist, recorded on the file itself (private to this OAuth client).
const String _kindProp = 'osNoteKind';

const int _maxTitle = 1000;
const int _maxText = 20000;
const int _maxItemText = 1000;
const int _maxItems = 999;
const int _derivedTitle = 80;

const int _pageSize = 100;
const int _maxPages = 4;
const int _maxBodies = 80;
const int _bodyConcurrency = 6;

/// A checklist only if every line carries a marker — the fallback when a file
/// has no stored kind.
final RegExp _checklistLine = RegExp(r'^\s*\[[ xX]?\]');

/// Fixed multipart boundary — a constant is easy to assert against the payload.
const String _boundary = 'personal-os-note-3f9c2a71d4e84b06';

/// One line of a checklist note. One level of nesting.
class NoteItem {
  const NoteItem({required this.text, required this.checked, required this.nested});
  final String text;
  final bool checked;
  final bool nested;
}

class Note {
  const Note({
    required this.id,
    required this.title,
    required this.text,
    required this.items,
    required this.createdAt,
    required this.updatedAt,
    required this.url,
  });

  /// The Drive file id. Stable across edits.
  final String id;
  final String title;

  /// Body text for a prose note; "" for a checklist.
  final String text;

  /// Checklist lines; empty for a prose note.
  final List<NoteItem> items;
  final String createdAt;
  final String updatedAt;

  /// Opens the note in Google Docs.
  final String url;

  bool get isList => items.isNotEmpty || text.isEmpty;
}

/// What the composer and editor send back.
sealed class NoteInput {
  const NoteInput({required this.title});
  final String title;
  String get kind;
}

class NoteTextInput extends NoteInput {
  const NoteTextInput({required super.title, required this.text});
  final String text;
  @override
  String get kind => 'text';
}

class NoteListInput extends NoteInput {
  const NoteListInput({required super.title, required this.items});
  final List<NoteItem> items;
  @override
  String get kind => 'list';
}

/// Raised for input/round-trip problems Google would only reject more cryptically.
class NotesException implements Exception {
  const NotesException(this.message);
  final String message;
  @override
  String toString() => message;
}

// ─── Checklist ⇄ text ────────────────────────────────────────────────────────

/// Parses the editor's textarea format. A line with no `[ ]` marker is unchecked;
/// leading whitespace nests it under the line above. Blank lines are dropped.
List<NoteItem> parseChecklist(String source) {
  final items = <NoteItem>[];

  for (final raw in source.split('\n')) {
    if (raw.trim().isEmpty) continue;
    if (items.length >= _maxItems) break;

    final nested = RegExp(r'^[ \t]').hasMatch(raw);
    final line = raw.trim();
    final marked = RegExp(r'^\[([ xX]?)\]\s*(.*)$').firstMatch(line);
    final text = (marked != null ? (marked[2] ?? '') : line).trim();
    if (text.isEmpty) continue;

    items.add(NoteItem(
      text: _clip(text, _maxItemText),
      checked: RegExp(r'[xX]').hasMatch(marked?[1] ?? ''),
      nested: nested,
    ));
  }

  return items;
}

/// Inverse of [parseChecklist] — the editor's initial value, and what we store.
String formatChecklist(List<NoteItem> items) {
  return items
      .map((item) => '${item.nested ? '  ' : ''}[${item.checked ? 'x' : ' '}] ${item.text}')
      .join('\n');
}

// ─── Note ⇄ file ─────────────────────────────────────────────────────────────

String _noteText(NoteInput input) {
  return input is NoteListInput
      ? formatChecklist(input.items)
      : _clip((input as NoteTextInput).text, _maxText);
}

/// The Drive filename. Drive rejects an empty name, so an untitled note is named
/// after its first non-empty line, with any checklist marker stripped.
String _driveName(NoteInput input) {
  final title = input.title.trim();
  if (title.isNotEmpty) return _clip(title, _maxTitle);

  for (final line in _noteText(input).split('\n')) {
    final stripped = line.trim().replaceFirst(RegExp(r'^\[[ xX]?\]\s*'), '');
    if (stripped.isNotEmpty) return _clip(stripped, _derivedTitle);
  }
  return 'Untitled note';
}

/// Cleans up what `files.export` hands back: a leading UTF-8 BOM, CRLF endings,
/// and a trailing newline we never wrote.
String _normaliseBody(String raw) {
  var s = raw;
  if (s.startsWith('﻿')) s = s.substring(1);
  s = s.replaceAll('\r\n', '\n');
  s = s.replaceFirst(RegExp(r'\n+$'), '');
  return s;
}

String _noteKind(Map<String, dynamic> file, String body) {
  final props = file['appProperties'] as Map<String, dynamic>?;
  final stored = props?[_kindProp];
  if (stored == 'list' || stored == 'text') return stored as String;

  // No stored kind: a note from before this property, or a file we didn't write.
  final lines = body.split('\n').where((l) => l.trim().isNotEmpty).toList();
  return lines.isNotEmpty && lines.every((l) => _checklistLine.hasMatch(l)) ? 'list' : 'text';
}

Note? _toNote(Map<String, dynamic> file, String body) {
  final id = file['id'] as String?;
  if (id == null) return null;
  final kind = _noteKind(file, body);

  final created = file['createdTime'] as String? ?? '';
  final modified = file['modifiedTime'] as String? ?? created;
  final webViewLink = file['webViewLink'] as String?;

  return Note(
    id: id,
    title: file['name'] as String? ?? '',
    text: kind == 'list' ? '' : body,
    items: kind == 'list' ? parseChecklist(body) : const [],
    createdAt: created,
    updatedAt: modified,
    url: (webViewLink != null && webViewLink.isNotEmpty)
        ? webViewLink
        : 'https://docs.google.com/document/d/$id/edit',
  );
}

// ─── Multipart upload ────────────────────────────────────────────────────────

/// A `multipart/related` body: JSON metadata, then the note text. One request
/// sets the filename *and* replaces the content, making an edit a true in-place
/// update. Throws if the content collides with the reserved boundary.
({Map<String, String> headers, String body}) _multipart(Map<String, Object?> metadata, String text) {
  final meta = jsonEncode(metadata);

  if (meta.contains(_boundary) || text.contains(_boundary)) {
    throw const NotesException('This note contains a reserved marker string — reword it slightly.');
  }

  return (
    headers: {'Content-Type': 'multipart/related; boundary=$_boundary'},
    body: '--$_boundary\r\n'
        'Content-Type: application/json; charset=UTF-8\r\n\r\n'
        '$meta\r\n'
        '--$_boundary\r\n'
        'Content-Type: text/plain; charset=UTF-8\r\n\r\n'
        '$text\r\n'
        '--$_boundary--',
  );
}

/// Rejects input Google would only reject more cryptically.
void _validate(NoteInput input) {
  if (input.title.length > _maxTitle) {
    throw const NotesException('Title is too long — 1000 characters maximum.');
  }

  if (input is NoteTextInput) {
    if (input.title.trim().isEmpty && input.text.trim().isEmpty) {
      throw const NotesException('Give the note a title or some text.');
    }
    if (input.text.length > _maxText) {
      throw const NotesException('Note is too long — 20000 characters maximum.');
    }
    return;
  }

  final list = input as NoteListInput;
  if (list.title.trim().isEmpty && list.items.isEmpty) {
    throw const NotesException('Give the checklist a title or at least one item.');
  }
  if (list.items.length > _maxItems) {
    throw const NotesException('Too many items — 999 per note maximum.');
  }
}

class NotesApi {
  NotesApi(this._client);
  final GoogleClient _client;

  /// Creates the notes folder and returns its id. Does not persist it — the
  /// repository does, alongside the other provisioned ids.
  Future<String> createNotesFolder() async {
    final folder = await _client.postJson(
      Uri.parse('$kDriveApiBase/files?fields=id'),
      body: {'name': kNotesFolderName, 'mimeType': _folderMime},
    ) as Map<String, dynamic>;

    final id = folder['id'] as String?;
    if (id == null) throw const NotesException('Drive created the notes folder but returned no id.');
    return id;
  }

  Future<List<Map<String, dynamic>>> _listFiles(String folderId) async {
    final files = <Map<String, dynamic>>[];
    String? pageToken;
    var pages = 0;

    do {
      final params = <String, String>{
        // `folderId` is a Drive id we wrote to our own database, so it can't
        // carry a quote into this expression.
        'q': "'$folderId' in parents and trashed = false and mimeType = '$_docMime'",
        'orderBy': 'modifiedTime desc',
        'pageSize': '$_pageSize',
        'fields': _listFields,
      };
      if (pageToken != null) params['pageToken'] = pageToken;

      final res = await _client.getJson(
        Uri.parse('$kDriveApiBase/files').replace(queryParameters: params),
      ) as Map<String, dynamic>;

      final list = res['files'] as List<dynamic>? ?? const [];
      for (final f in list) {
        files.add(f as Map<String, dynamic>);
      }
      final next = res['nextPageToken'] as String?;
      pageToken = (next != null && next.isNotEmpty) ? next : null;
    } while (pageToken != null && ++pages < _maxPages);

    return files;
  }

  /// One note's text. A note deleted or unshared between the listing and this
  /// export shouldn't take the page down — 404/403 degrade to an empty body.
  Future<String> _fetchBody(Map<String, dynamic> file) async {
    final id = file['id'] as String? ?? '';
    try {
      final raw = await _client.getText(
        Uri.parse('$kDriveApiBase/files/${Uri.encodeComponent(id)}/export')
            .replace(queryParameters: {'mimeType': 'text/plain'}),
        headers: {'Accept': 'text/plain'},
      );
      return _normaliseBody(raw);
    } on GoogleApiException catch (e) {
      if (e.status == 404 || e.status == 403) return '';
      rethrow;
    }
  }

  Future<List<Note>> listNotes(String folderId) async {
    final files = (await _listFiles(folderId)).where((f) => f['id'] != null).toList();
    final notes = <Note>[];

    final withText = files.length > _maxBodies ? files.sublist(0, _maxBodies) : files;
    final titlesOnly = files.length > _maxBodies ? files.sublist(_maxBodies) : const <Map<String, dynamic>>[];

    for (var i = 0; i < withText.length; i += _bodyConcurrency) {
      final end = (i + _bodyConcurrency) > withText.length ? withText.length : i + _bodyConcurrency;
      final chunk = withText.sublist(i, end);
      final bodies = await Future.wait(chunk.map(_fetchBody));
      for (var j = 0; j < chunk.length; j++) {
        final note = _toNote(chunk[j], bodies[j]);
        if (note != null) notes.add(note);
      }
    }

    for (final file in titlesOnly) {
      final note = _toNote(file, '');
      if (note != null) notes.add(note);
    }

    notes.sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
    return notes;
  }

  Future<Note> createNote(String folderId, NoteInput input) async {
    _validate(input);
    final text = _noteText(input);

    final mp = _multipart(
      {
        'name': _driveName(input),
        'parents': [folderId],
        // Google converts the uploaded text into a real Doc.
        'mimeType': _docMime,
        'appProperties': {_kindProp: input.kind},
      },
      text,
    );

    final file = await _client.postJson(
      Uri.parse('$kDriveUploadBase/files?uploadType=multipart&fields=$_fields'),
      body: mp.body,
      headers: mp.headers,
    ) as Map<String, dynamic>;

    final note = _toNote(file, text);
    if (note == null) throw const NotesException('Drive created the note but returned no id for it.');
    return note;
  }

  /// Saves an existing note — a genuine in-place update. Same id, link, and
  /// creation date survive. No `parents`: a metadata update can't reassign them.
  Future<Note> updateNote(String id, NoteInput input) async {
    _validate(input);
    final text = _noteText(input);

    final mp = _multipart(
      {
        'name': _driveName(input),
        'mimeType': _docMime,
        'appProperties': {_kindProp: input.kind},
      },
      text,
    );

    final file = await _client.patchJson(
      Uri.parse('$kDriveUploadBase/files/${Uri.encodeComponent(id)}?uploadType=multipart&fields=$_fields'),
      body: mp.body,
      headers: mp.headers,
    ) as Map<String, dynamic>;

    final note = _toNote(file, text);
    if (note == null) throw const NotesException('Drive saved the note but returned no id for it.');
    return note;
  }

  /// Moves a note to Drive's trash (recoverable for 30 days), never a permanent
  /// `files.delete`.
  Future<void> trashNote(String id) async {
    await _client.patchJson(
      Uri.parse('$kDriveApiBase/files/${Uri.encodeComponent(id)}?fields=id'),
      body: {'trashed': true},
    );
  }
}

/// Substring search across title, body and checklist lines. Done in Dart because
/// Drive's `q` can only match a file's *name*, not the text inside a Doc.
List<Note> searchNotes(List<Note> notes, String query) {
  final q = query.trim().toLowerCase();
  if (q.isEmpty) return notes;

  return notes.where((note) {
    if (note.title.toLowerCase().contains(q)) return true;
    if (note.text.toLowerCase().contains(q)) return true;
    return note.items.any((item) => item.text.toLowerCase().contains(q));
  }).toList();
}

/// A short digest of recent notes, for the AI page's context block.
String notesDigest(List<Note> notes, {int limit = 8}) {
  final take = notes.length > limit ? notes.sublist(0, limit) : notes;
  return take.map((note) {
    final heading = note.title.isNotEmpty ? note.title : '(untitled)';
    final body = note.items.isNotEmpty
        ? note.items.take(8).map((i) => '${i.checked ? '[x]' : '[ ]'} ${i.text}').join('; ')
        : _clip(note.text.replaceAll(RegExp(r'\s+'), ' '), 200);
    return '- $heading: $body';
  }).join('\n');
}

String _clip(String s, int n) => s.length <= n ? s : s.substring(0, n);
