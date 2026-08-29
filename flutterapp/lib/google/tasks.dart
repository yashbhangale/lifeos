/// Google Tasks REST wrapper. PORT of `src/lib/google/tasks.ts`.
///
/// `userId` is dropped throughout — the injected [GoogleClient] owns the token.
/// The one rule that must survive the port: a task's `due` is a **date only**
/// that Google always echoes back as `00:00:00.000Z`, so it is written as
/// midnight-UTC and never timezone-converted (converting would land a task a day
/// early west of UTC). Display goes through `taskDueLabel` in `core/date.dart`.
library;

import '../core/constants.dart';
import 'client.dart';

class TaskList {
  const TaskList({required this.id, required this.title});
  final String id;
  final String title;
}

class TaskItem {
  const TaskItem({
    required this.id,
    required this.listId,
    required this.listTitle,
    required this.title,
    required this.notes,
    required this.due,
    required this.completed,
    required this.position,
    required this.parent,
  });

  final String id;
  final String listId;
  final String listTitle;
  final String title;
  final String? notes;

  /// RFC3339 date-only string (`…T00:00:00.000Z`), or null. Never tz-convert it.
  final String? due;
  final bool completed;
  final String position;

  /// Parent task id for a subtask, else null.
  final String? parent;
}

class NestedTask {
  const NestedTask({required this.task, required this.children});
  final TaskItem task;
  final List<TaskItem> children;
}

class TaskInput {
  const TaskInput({required this.title, required this.notes, required this.due});
  final String title;
  final String notes;

  /// `YYYY-MM-DD`, or "" for no due date.
  final String due;
}

class TasksApi {
  TasksApi(this._client);
  final GoogleClient _client;

  Future<List<TaskList>> taskLists() async {
    final res = await _client.getJson(Uri.parse('$kTasksApiBase/users/@me/lists?maxResults=50'));
    return _items(res).map((raw) {
      final m = raw as Map<String, dynamic>;
      return TaskList(id: m['id'] as String, title: (m['title'] as String?) ?? 'Tasks');
    }).toList();
  }

  TaskItem _normalise(Map<String, dynamic> raw, TaskList list, bool completed) {
    final title = (raw['title'] as String?)?.trim();
    final notes = (raw['notes'] as String?)?.trim();
    return TaskItem(
      id: raw['id'] as String,
      listId: list.id,
      listTitle: list.title,
      title: (title == null || title.isEmpty) ? '(untitled)' : title,
      notes: (notes == null || notes.isEmpty) ? null : notes,
      due: raw['due'] as String?,
      completed: completed,
      position: (raw['position'] as String?) ?? '',
      parent: raw['parent'] as String?,
    );
  }

  Future<List<TaskItem>> _fetchList(TaskList list, {required bool completed}) async {
    final res = await _client.getJson(
      Uri.parse('$kTasksApiBase/lists/${Uri.encodeComponent(list.id)}/tasks').replace(
        queryParameters: {
          'showCompleted': '$completed',
          // Ticking a task also hides it, so completed tasks are unreachable
          // without showHidden — the two flags move together.
          'showHidden': '$completed',
          'showDeleted': 'false',
          'maxResults': '100',
        },
      ),
    );

    final out = <TaskItem>[];
    for (final raw in _items(res)) {
      final m = raw as Map<String, dynamic>;
      if (m['deleted'] == true) continue;
      if ((m['status'] == 'completed') != completed) continue;
      out.add(_normalise(m, list, completed));
    }
    return out;
  }

  /// Runs [read] against the chosen lists, tolerating one list failing.
  /// `listId` null means every list.
  Future<List<TaskItem>> _acrossLists(
    String? listId,
    Future<List<TaskItem>> Function(TaskList list) read,
  ) async {
    final all = await taskLists();
    final wanted = listId != null ? all.where((l) => l.id == listId).toList() : all;
    final perList = await Future.wait(wanted.map((list) async {
      try {
        return await read(list);
      } catch (_) {
        return <TaskItem>[];
      }
    }));
    return perList.expand((e) => e).toList();
  }

  /// Incomplete tasks, due-dated first (soonest first), then undated by position.
  Future<List<TaskItem>> incompleteTasks(String? listId) async {
    final tasks = await _acrossLists(listId, (list) => _fetchList(list, completed: false));
    tasks.sort((a, b) {
      final ad = a.due, bd = b.due;
      if (ad != null && bd != null) return ad.compareTo(bd);
      if (ad != null) return -1;
      if (bd != null) return 1;
      return a.position.compareTo(b.position);
    });
    return tasks;
  }

  /// Recently completed tasks, so a mis-tick can be undone from the app.
  Future<List<TaskItem>> completedTasks(String? listId, {int limit = 25}) async {
    final tasks = await _acrossLists(listId, (list) => _fetchList(list, completed: true));
    tasks.sort((a, b) => b.position.compareTo(a.position));
    return tasks.length > limit ? tasks.sublist(0, limit) : tasks;
  }

  /// Google Tasks discards the time part of `due` and reports `00:00:00.000Z`, so
  /// we send midnight UTC for the picked date and never convert it.
  String? _dueValue(String date) => date.isEmpty ? null : '${date}T00:00:00.000Z';

  Future<void> createTask(String listId, TaskInput input) async {
    await _client.postJson(
      Uri.parse('$kTasksApiBase/lists/${Uri.encodeComponent(listId)}/tasks'),
      body: {
        'title': input.title,
        'notes': input.notes.isEmpty ? null : input.notes,
        'due': _dueValue(input.due),
      },
    );
  }

  Future<void> updateTask(String listId, String taskId, TaskInput input) async {
    // Explicit nulls clear a field; omitting the key would leave it alone.
    await _client.patchJson(
      Uri.parse('$kTasksApiBase/lists/${Uri.encodeComponent(listId)}/tasks/${Uri.encodeComponent(taskId)}'),
      body: {
        'title': input.title,
        'notes': input.notes.isEmpty ? null : input.notes,
        'due': _dueValue(input.due),
      },
    );
  }

  Future<void> deleteTask(String listId, String taskId) async {
    await _client.delete(
      Uri.parse('$kTasksApiBase/lists/${Uri.encodeComponent(listId)}/tasks/${Uri.encodeComponent(taskId)}'),
    );
  }

  /// Marks a task complete — Google stays the source of truth.
  Future<void> completeTask(String listId, String taskId) async {
    await _client.patchJson(
      Uri.parse('$kTasksApiBase/lists/${Uri.encodeComponent(listId)}/tasks/${Uri.encodeComponent(taskId)}'),
      body: {'status': 'completed'},
    );
  }

  /// Re-opens a task. `completed` must be cleared alongside `status` or Google
  /// keeps the date; `hidden` too, or the reopened task stays out of the view.
  Future<void> uncompleteTask(String listId, String taskId) async {
    await _client.patchJson(
      Uri.parse('$kTasksApiBase/lists/${Uri.encodeComponent(listId)}/tasks/${Uri.encodeComponent(taskId)}'),
      body: {'status': 'needsAction', 'completed': null, 'hidden': false},
    );
  }
}

/// Groups subtasks under their parent, preserving the incoming order of the
/// top-level tasks. A subtask whose parent isn't in the list (already completed)
/// is promoted to top level rather than dropped.
List<NestedTask> nestTasks(List<TaskItem> tasks) {
  final byId = {for (final t in tasks) t.id: t};
  final children = <String, List<TaskItem>>{};

  for (final task in tasks) {
    final p = task.parent;
    if (p == null || p.isEmpty || !byId.containsKey(p)) continue;
    (children[p] ??= []).add(task);
  }

  return tasks
      .where((t) => t.parent == null || t.parent!.isEmpty || !byId.containsKey(t.parent))
      .map((task) {
    final kids = children[task.id] ?? <TaskItem>[];
    kids.sort((a, b) => a.position.compareTo(b.position));
    return NestedTask(task: task, children: kids);
  }).toList();
}

List<dynamic> _items(dynamic res) {
  if (res is Map && res['items'] is List) return res['items'] as List<dynamic>;
  return const [];
}
