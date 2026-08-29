/// Create / edit / delete a Google Task. The list is chosen only when creating —
/// the Tasks API can't move a task between lists, so on edit the list is shown
/// fixed (matching the calendar form). `due` is a date-only value; the wrapper
/// stamps it midnight-UTC, so it's never timezone-converted here either. The
/// provider is passed in explicitly because Navigator.push escapes the provider
/// subtree the list set up.
library;

import 'package:flutter/material.dart';

import '../../core/date.dart';
import '../../core/theme/typography.dart';
import '../../google/tasks.dart';
import 'tasks_provider.dart';

class TaskFormScreen extends StatefulWidget {
  const TaskFormScreen({super.key, required this.provider, this.task});

  final TasksProvider provider;

  /// Null for "new task"; a task for "edit".
  final TaskItem? task;

  @override
  State<TaskFormScreen> createState() => _TaskFormScreenState();
}

class _TaskFormScreenState extends State<TaskFormScreen> {
  late final TextEditingController _title;
  late final TextEditingController _notes;

  String _dueISO = '';
  String _listId = '';
  String _listTitle = '';
  List<TaskList> _lists = const [];

  bool _saving = false;
  bool _deleting = false;

  bool get _editing => widget.task != null;

  @override
  void initState() {
    super.initState();
    final t = widget.task;
    if (t != null) {
      _title = TextEditingController(text: t.title == '(untitled)' ? '' : t.title);
      _notes = TextEditingController(text: t.notes ?? '');
      _dueISO = _dueToISO(t.due);
      _listId = t.listId;
      _listTitle = t.listTitle;
    } else {
      _title = TextEditingController();
      _notes = TextEditingController();
      _loadLists();
    }
  }

  @override
  void dispose() {
    _title.dispose();
    _notes.dispose();
    super.dispose();
  }

  Future<void> _loadLists() async {
    final lists = await widget.provider.taskLists();
    if (!mounted || lists.isEmpty) return;
    setState(() {
      _lists = lists;
      // Prefer the Settings list when it still exists, else the first list.
      final preferred = widget.provider.preferredListId;
      final match = lists.where((l) => l.id == preferred).toList();
      final chosen = match.isNotEmpty ? match.first : lists.first;
      _listId = chosen.id;
      _listTitle = chosen.title;
    });
  }

  void _toast(String message) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(_editing ? 'Edit task' : 'New task'),
        actions: [
          if (_editing)
            IconButton(
              tooltip: 'Delete',
              onPressed: _deleting ? null : _delete,
              icon: const Icon(Icons.delete_outline),
            ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            controller: _title,
            textCapitalization: TextCapitalization.sentences,
            autofocus: !_editing,
            decoration: const InputDecoration(
              labelText: 'Title',
              hintText: 'Buy milk',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          _listField(),
          _DueRow(
            iso: _dueISO,
            onPick: _pickDue,
            onClear: _dueISO.isEmpty ? null : () => setState(() => _dueISO = ''),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _notes,
            minLines: 2,
            maxLines: 6,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(
              labelText: 'Notes',
              hintText: 'Optional',
              border: OutlineInputBorder(),
              alignLabelWithHint: true,
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? 'Saving…' : (_editing ? 'Save changes' : 'Create task')),
          ),
        ],
      ),
    );
  }

  Widget _listField() {
    if (_editing) {
      return ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.checklist_outlined),
        title: const Text('List'),
        subtitle: Text(_listTitle.isEmpty ? 'Tasks' : _listTitle),
      );
    }
    if (_lists.isEmpty) {
      // Lists still loading (or unreadable) — the Save guard covers the empty id.
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 8),
        child: Text('Loading lists…'),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: DropdownButtonFormField<String>(
        initialValue: _listId.isEmpty ? null : _listId,
        isExpanded: true,
        decoration: const InputDecoration(
          labelText: 'List',
          border: OutlineInputBorder(),
        ),
        items: [
          for (final l in _lists)
            DropdownMenuItem(value: l.id, child: Text(l.title, overflow: TextOverflow.ellipsis)),
        ],
        onChanged: (v) {
          if (v == null) return;
          setState(() {
            _listId = v;
            final match = _lists.where((l) => l.id == v).toList();
            _listTitle = match.isNotEmpty ? match.first.title : v;
          });
        },
      ),
    );
  }

  Future<void> _pickDue() async {
    final initial = _dueISO.isEmpty ? DateTime.now() : _dateFromISO(_dueISO);
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    if (picked == null) return;
    setState(() => _dueISO = _isoFromDate(picked));
  }

  Future<void> _save() async {
    if (_title.text.trim().isEmpty) {
      _toast('Give the task a title.');
      return;
    }
    if (_listId.isEmpty) {
      _toast('Pick a list first.');
      return;
    }
    setState(() => _saving = true);

    final input = TaskInput(
      title: _title.text.trim(),
      notes: _notes.text.trim(),
      due: _dueISO,
    );

    // On edit the list is fixed to the task's own list.
    final error = _editing
        ? await widget.provider.updateTask(widget.task!.listId, widget.task!.id, input)
        : await widget.provider.createTask(_listId, input);

    if (!mounted) return;
    setState(() => _saving = false);
    if (error != null) {
      _toast(error);
      return;
    }
    Navigator.of(context).pop();
  }

  Future<void> _delete() async {
    final t = widget.task!;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Delete "${t.title}"?'),
        content: const Text('This removes the task from Google Tasks.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok != true) return;

    setState(() => _deleting = true);
    final error = await widget.provider.deleteTask(t.listId, t.id);
    if (!mounted) return;
    setState(() => _deleting = false);
    if (error != null) {
      _toast(error);
      return;
    }
    Navigator.of(context).pop();
  }
}

class _DueRow extends StatelessWidget {
  const _DueRow({required this.iso, required this.onPick, this.onClear});
  final String iso;
  final VoidCallback onPick;
  final VoidCallback? onClear;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.event_outlined),
      title: const Text('Due date'),
      subtitle: Text(
        iso.isEmpty ? 'None' : formatISODateFull(iso),
        style: iso.isEmpty ? null : LifeText.mono(Theme.of(context).textTheme.bodyMedium),
      ),
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (onClear != null)
            IconButton(
              tooltip: 'Clear',
              onPressed: onClear,
              icon: const Icon(Icons.clear, size: 18),
            ),
          TextButton(onPressed: onPick, child: const Text('Pick')),
        ],
      ),
    );
  }
}

String _pad2(int n) => n.toString().padLeft(2, '0');

String _isoFromDate(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${_pad2(d.month)}-${_pad2(d.day)}';

DateTime _dateFromISO(String iso) {
  final parts = iso.split('-');
  if (parts.length != 3) return DateTime.now();
  final y = int.tryParse(parts[0]);
  final m = int.tryParse(parts[1]);
  final d = int.tryParse(parts[2]);
  if (y == null || m == null || d == null) return DateTime.now();
  return DateTime(y, m, d);
}

/// The calendar date inside a Google Tasks `due` string, read in UTC — the API
/// always reports `00:00:00.000Z`, so the UTC components are the intended date.
String _dueToISO(String? due) {
  if (due == null || due.isEmpty) return '';
  final d = DateTime.tryParse(due)?.toUtc();
  if (d == null) return '';
  return '${d.year.toString().padLeft(4, '0')}-${_pad2(d.month)}-${_pad2(d.day)}';
}
