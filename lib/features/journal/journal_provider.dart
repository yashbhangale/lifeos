/// Screen state for Journal: the parsed document, a client-side search over its
/// entries, and the insert-only writes. When no journal document has been
/// provisioned yet, [needsDoc] is true and the screen offers to create one.
/// A failure becomes a message, with [needsReconnect] set when the Google grant
/// must be renewed.
library;

import 'package:flutter/foundation.dart';

import '../../core/date.dart';
import '../../data/services.dart';
import '../../google/client.dart';
import '../../google/docs.dart';
import '../auth/session.dart';
import 'journal_repository.dart';

class JournalProvider extends ChangeNotifier {
  JournalProvider(Services services, this._session)
      : _repo = JournalRepository(services, _session);

  final JournalRepository _repo;
  final SessionController _session;

  Journal? _journal;
  bool _loading = true;
  bool _creating = false;
  String? _error;
  bool _needsReconnect = false;
  String _query = '';
  List<JournalSearchResult> _results = const [];

  Journal? get journal => _journal;
  List<JournalEntry> get entries => _journal?.entries ?? const [];
  bool get loading => _loading;
  bool get creating => _creating;
  String? get error => _error;
  bool get needsReconnect => _needsReconnect;

  /// True when there's no journal document to read yet.
  bool get needsDoc => !_repo.hasDoc;

  String get query => _query;
  bool get searching => _query.trim().isNotEmpty;
  List<JournalSearchResult> get results => _results;
  String get timezone => _session.timezone;

  /// The heading a brand-new entry defaults to — today, in the exact shape
  /// `parseHeadingDate` reads back.
  String get todayHeading => journalHeadingDate(timezone);

  Future<void> load() async {
    if (_session.user == null) return;

    _loading = true;
    _error = null;
    _needsReconnect = false;
    notifyListeners();

    if (needsDoc) {
      _journal = null;
      _loading = false;
      notifyListeners();
      return;
    }

    try {
      _journal = await _repo.fetch();
      _reapplySearch();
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

  /// Provisions the journal document on demand, then loads it.
  Future<String?> createDoc() async {
    _creating = true;
    notifyListeners();
    String? error;
    try {
      await _repo.ensureDoc();
    } on GoogleApiException catch (e) {
      error = e.message;
      _needsReconnect = e.needsReconnect;
    } catch (e) {
      error = '$e';
    }
    _creating = false;
    if (error == null) {
      await load();
    } else {
      notifyListeners();
    }
    return error;
  }

  void search(String query) {
    _query = query;
    _reapplySearch();
    notifyListeners();
  }

  void _reapplySearch() {
    final j = _journal;
    final q = _query.trim();
    _results = (j == null || q.isEmpty) ? const [] : searchJournal(j, q);
  }

  Future<String?> addEntry(String heading, String body) =>
      _mutate(() => _repo.addEntry(heading, body));

  Future<String?> appendToEntry(String heading, String text) =>
      _mutate(() => _repo.appendToEntry(heading, text));

  Future<String?> _mutate(Future<void> Function() run) async {
    try {
      await run();
    } on GoogleApiException catch (e) {
      return e.message;
    } catch (e) {
      return '$e';
    }
    await load();
    return null;
  }
}
