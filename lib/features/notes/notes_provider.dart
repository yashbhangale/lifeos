/// Screen state for Notes: the note list (with a client-side search) plus the two
/// pre-list gates the web app had — [needsConsent] when the Drive scope is missing
/// and [needsFolder] before the notes folder is provisioned. A failure becomes a
/// message, with [needsReconnect] set when the Google grant must be renewed.
library;

import 'package:flutter/foundation.dart';

import '../../data/services.dart';
import '../../google/client.dart';
import '../../google/notes.dart';
import '../auth/session.dart';
import 'notes_repository.dart';

class NotesProvider extends ChangeNotifier {
  NotesProvider(Services services, this._session)
      : _repo = NotesRepository(services, _session);

  final NotesRepository _repo;
  final SessionController _session;

  List<Note> _notes = const [];
  bool _loading = true;
  bool _creatingFolder = false;
  String? _error;
  bool _needsReconnect = false;
  bool _needsConsent = false;
  bool _needsFolder = false;
  String _query = '';

  List<Note> get notes => _notes;
  bool get loading => _loading;
  bool get creatingFolder => _creatingFolder;
  String? get error => _error;
  bool get needsReconnect => _needsReconnect;
  bool get needsConsent => _needsConsent;
  bool get needsFolder => _needsFolder;
  String get query => _query;
  bool get searching => _query.trim().isNotEmpty;

  /// The notes matching the current query (all of them when the query is blank).
  List<Note> get visible => searchNotes(_notes, _query);

  Future<void> load() async {
    if (_session.user == null) return;

    _loading = true;
    _error = null;
    _needsReconnect = false;
    _needsConsent = false;
    _needsFolder = false;
    notifyListeners();

    try {
      final result = await _repo.load();
      _notes = result.notes;
      _needsConsent = result.needsConsent;
      _needsFolder = result.needsFolder;
    } on GoogleApiException catch (e) {
      _error = e.message;
      _needsReconnect = e.needsReconnect;
    } catch (e) {
      _error = '$e';
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  /// Provisions the notes folder on demand, then reloads.
  Future<String?> createFolder() async {
    _creatingFolder = true;
    notifyListeners();
    String? error;
    try {
      await _repo.ensureFolder();
    } on GoogleApiException catch (e) {
      error = e.message;
      _needsReconnect = e.needsReconnect;
    } catch (e) {
      error = '$e';
    }
    _creatingFolder = false;
    if (error == null) {
      await load();
    } else {
      notifyListeners();
    }
    return error;
  }

  void search(String query) {
    _query = query;
    notifyListeners();
  }

  Future<String?> saveNote(NoteInput input, {String? id}) => _mutate(
        () => id == null ? _repo.createNote(input) : _repo.updateNote(id, input),
      );

  Future<String?> trashNote(String id) => _mutate(() => _repo.trashNote(id));

  Future<String?> _mutate(Future<void> Function() run) async {
    try {
      await run();
    } on GoogleApiException catch (e) {
      return e.message;
    } on NotesException catch (e) {
      return e.message;
    } catch (e) {
      return '$e';
    }
    await load();
    return null;
  }
}
