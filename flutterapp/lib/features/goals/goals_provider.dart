/// Screen state for the Goals tab: loads the active and completed lists, and
/// forwards every mutation to the repository, reloading after each so the two
/// lists (and derived status) stay in sync.
library;

import 'package:flutter/foundation.dart';

import '../../data/db/models/goal.dart';
import '../../data/services.dart';
import '../auth/session.dart';
import 'goals_repository.dart';

class GoalsProvider extends ChangeNotifier {
  GoalsProvider(Services services, this._session) : _repo = GoalsRepository(services);

  final GoalsRepository _repo;
  final SessionController _session;

  bool _loading = true;
  String? _error;
  List<GoalRow> _active = const [];
  List<GoalRow> _completed = const [];

  bool get loading => _loading;
  String? get error => _error;
  List<GoalRow> get active => _active;
  List<GoalRow> get completed => _completed;

  Future<void> load() async {
    final user = _session.user;
    if (user == null) return;

    _loading = true;
    _error = null;
    notifyListeners();

    try {
      final activeFuture = _repo.active(user.id);
      final completedFuture = _repo.completed(user.id);
      _active = await activeFuture;
      _completed = await completedFuture;
    } catch (e) {
      _error = '$e';
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  /// Validates and creates. Returns an error message on failure, or null on
  /// success (after reloading the lists).
  Future<String?> create({
    required String title,
    required String description,
    required String category,
    required String targetDateISO,
    required int progress,
  }) async {
    final user = _session.user;
    if (user == null) return 'Not signed in.';

    final result = validateGoal(
      title: title,
      description: description,
      category: category,
      targetDateISO: targetDateISO,
      progress: progress,
    );
    if (result.error != null) return result.error;

    await _repo.create(user.id, result.input!);
    await load();
    return null;
  }

  Future<String?> update(
    GoalRow goal, {
    required String title,
    required String description,
    required String category,
    required String targetDateISO,
    required int progress,
  }) async {
    final result = validateGoal(
      title: title,
      description: description,
      category: category,
      targetDateISO: targetDateISO,
      progress: progress,
    );
    if (result.error != null) return result.error;

    await _repo.update(goal, result.input!);
    await load();
    return null;
  }

  Future<void> setProgress(GoalRow goal, int progress) async {
    await _repo.setProgress(goal, progress);
    await load();
  }

  Future<void> complete(GoalRow goal) async {
    await _repo.complete(goal);
    await load();
  }

  Future<void> reopen(GoalRow goal) async {
    await _repo.reopen(goal);
    await load();
  }

  Future<void> delete(GoalRow goal) async {
    await _repo.delete(goal);
    await load();
  }
}
