/// Screen state for Tasks: the incomplete tasks (subtasks nested under parents)
/// plus a short tail of recently completed ones. One load fires both reads in
/// parallel; a failure becomes a message, with [needsReconnect] set when the
/// Google grant must be renewed. Mutations reload on success and return an error
/// string on failure so the caller can surface it without losing its place.
library;

import 'package:flutter/foundation.dart';

import '../../data/services.dart';
import '../../google/client.dart';
import '../../google/tasks.dart';
import '../auth/session.dart';
import 'tasks_repository.dart';

class TasksProvider extends ChangeNotifier {
  TasksProvider(Services services, this._session)
      : _repo = TasksRepository(services, _session);

  final TasksRepository _repo;
  final SessionController _session;

  List<NestedTask> _incomplete = const [];
  List<TaskItem> _completed = const [];
  bool _loading = true;
  String? _error;
  bool _needsReconnect = false;

  List<NestedTask> get incomplete => _incomplete;
  List<TaskItem> get completed => _completed;
  bool get loading => _loading;
  String? get error => _error;
  bool get needsReconnect => _needsReconnect;
  String get timezone => _session.timezone;

  /// The list a new task should default to (the Settings choice), or null for
  /// "no preference" — the form then falls back to the first list.
  String? get preferredListId => _session.settings?.taskListId;

  bool get isEmpty => _incomplete.isEmpty && _completed.isEmpty;

  Future<void> load() async {
    if (_session.user == null) return;

    _loading = true;
    _error = null;
    _needsReconnect = false;
    notifyListeners();

    try {
      final incompleteFuture = _repo.incomplete();
      final completedFuture = _repo.completed();
      _incomplete = await incompleteFuture;
      _completed = await completedFuture;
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

  /// The lists for the form's dropdown. Swallows failure to an empty list.
  Future<List<TaskList>> taskLists() async {
    try {
      return await _repo.taskLists();
    } catch (_) {
      return const [];
    }
  }

  Future<String?> createTask(String listId, TaskInput input) =>
      _mutate(() => _repo.createTask(listId, input));

  Future<String?> updateTask(String listId, String taskId, TaskInput input) =>
      _mutate(() => _repo.updateTask(listId, taskId, input));

  Future<String?> deleteTask(String listId, String taskId) =>
      _mutate(() => _repo.deleteTask(listId, taskId));

  Future<String?> completeTask(TaskItem task) =>
      _mutate(() => _repo.completeTask(task.listId, task.id));

  Future<String?> uncompleteTask(TaskItem task) =>
      _mutate(() => _repo.uncompleteTask(task.listId, task.id));

  /// Runs a mutation: null on success (after reloading), else the error message.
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
