/// The read/write half of Tasks for the current user. Pure REST lives in
/// `google/tasks.dart`; this layer supplies the per-user orchestration the web
/// app kept in its server actions — the `taskListId` setting (null = every list)
/// and cache invalidation after each mutation. The token is owned by the injected
/// [GoogleClient], so no `userId` is threaded into the API.
library;

import '../../data/cache.dart';
import '../../data/services.dart';
import '../../google/tasks.dart';
import '../auth/session.dart';

class TasksRepository {
  TasksRepository(this._services, this._session);

  final Services _services;
  final SessionController _session;
  late final TasksApi _api = TasksApi(_services.google);

  /// The chosen list, or null for "every list" — mirrors the web setting.
  String? get _listId => _session.settings?.taskListId;

  /// Incomplete tasks, subtasks grouped under their parent.
  Future<List<NestedTask>> incomplete() async {
    final flat = await _api.incompleteTasks(_listId);
    return nestTasks(flat);
  }

  /// A short tail of recently completed tasks, so a mis-tick can be undone.
  Future<List<TaskItem>> completed() => _api.completedTasks(_listId);

  /// Every list, for the form's target dropdown.
  Future<List<TaskList>> taskLists() => _api.taskLists();

  Future<void> createTask(String listId, TaskInput input) async {
    await _api.createTask(listId, input);
    await _invalidate();
  }

  Future<void> updateTask(String listId, String taskId, TaskInput input) async {
    await _api.updateTask(listId, taskId, input);
    await _invalidate();
  }

  Future<void> deleteTask(String listId, String taskId) async {
    await _api.deleteTask(listId, taskId);
    await _invalidate();
  }

  Future<void> completeTask(String listId, String taskId) async {
    await _api.completeTask(listId, taskId);
    await _invalidate();
  }

  Future<void> uncompleteTask(String listId, String taskId) async {
    await _api.uncompleteTask(listId, taskId);
    await _invalidate();
  }

  /// Drops the cached task view (the `tasks:<user>` prefix). Distinct from the
  /// `task-lists:` prefix, so the list catalogue survives a task edit. A no-op
  /// until P6 adds caching, but keeps a later cached read honest.
  Future<void> _invalidate() async {
    final userId = _session.user?.id;
    if (userId == null) return;
    await _services.cache.invalidate(CacheKey.tasks(userId));
  }
}
