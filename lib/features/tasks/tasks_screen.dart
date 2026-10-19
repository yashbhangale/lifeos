/// Tasks tab (P4, live Google Tasks). Open tasks group subtasks under their
/// parent; a tap opens the editor and the checkbox completes. A short tail of
/// recently completed tasks sits below so a mis-tick can be reopened. All reads
/// are live (caching arrives in P6), so pull-to-refresh re-hits Google.
library;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/date.dart';
import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../data/services.dart';
import '../../google/tasks.dart';
import '../auth/session.dart';
import '../common/reconnect_banner.dart';
import 'task_form_screen.dart';
import 'tasks_provider.dart';

class TasksScreen extends StatelessWidget {
  const TasksScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (ctx) =>
          TasksProvider(ctx.read<Services>(), ctx.read<SessionController>())..load(),
      child: const _TasksView(),
    );
  }
}

class _TasksView extends StatelessWidget {
  const _TasksView();

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<TasksProvider>();

    return Scaffold(
      appBar: AppBar(title: const Text('Tasks')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openForm(context, provider),
        icon: const Icon(Icons.add),
        label: const Text('New task'),
      ),
      body: Column(
        children: [
          if (provider.needsReconnect)
            ReconnectBanner(
              message: 'Reconnect Google to see your tasks.',
              onReconnect: () async {
                await context.read<SessionController>().signInWithGoogle();
                await provider.load();
              },
            ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: provider.load,
              child: _body(context, provider),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _openForm(BuildContext context, TasksProvider provider, {TaskItem? task}) {
    return Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => TaskFormScreen(provider: provider, task: task),
      ),
    );
  }

  Widget _body(BuildContext context, TasksProvider p) {
    if (p.loading && p.isEmpty) {
      return const _Filler(child: CircularProgressIndicator());
    }
    if (p.error != null) {
      return _Filler(child: Text(p.error!, textAlign: TextAlign.center));
    }

    final tz = p.timezone;
    return ListView(
      padding: const EdgeInsets.only(top: 4, bottom: 96),
      children: [
        if (p.incomplete.isEmpty)
          const _EmptyLine('No open tasks')
        else
          for (final nested in p.incomplete) ...[
            _TaskTile(
              task: nested.task,
              tz: tz,
              onToggle: () => _complete(context, p, nested.task),
              onTap: () => _openForm(context, p, task: nested.task),
            ),
            for (final child in nested.children)
              _TaskTile(
                task: child,
                tz: tz,
                indent: true,
                onToggle: () => _complete(context, p, child),
                onTap: () => _openForm(context, p, task: child),
              ),
          ],
        if (p.completed.isNotEmpty) ...[
          const _SectionLabel('Recently completed'),
          for (final task in p.completed)
            _TaskTile(
              task: task,
              tz: tz,
              done: true,
              onToggle: () => _reopen(context, p, task),
              onTap: () => _openForm(context, p, task: task),
            ),
        ],
        const SizedBox(height: 24),
      ],
    );
  }

  Future<void> _complete(BuildContext context, TasksProvider p, TaskItem task) async {
    final error = await p.completeTask(task);
    if (!context.mounted) return;
    _report(context, error);
  }

  Future<void> _reopen(BuildContext context, TasksProvider p, TaskItem task) async {
    final error = await p.uncompleteTask(task);
    if (!context.mounted) return;
    _report(context, error);
  }

  void _report(BuildContext context, String? error) {
    if (error == null || !context.mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error)));
  }
}

class _TaskTile extends StatelessWidget {
  const _TaskTile({
    required this.task,
    required this.tz,
    required this.onToggle,
    required this.onTap,
    this.indent = false,
    this.done = false,
  });

  final TaskItem task;
  final String tz;
  final VoidCallback onToggle;
  final VoidCallback onTap;
  final bool indent;
  final bool done;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    final overdue = !done && task.due != null && isOverdue(task.due!, tz);

    final meta = <Widget>[];
    if (task.due != null && task.due!.isNotEmpty) {
      meta.add(Text(
        taskDueLabel(task.due!, tz),
        style: LifeText.mono(text.bodySmall?.copyWith(
          color: overdue ? colors.destructive : colors.mutedForeground,
        )),
      ));
    }
    if (task.notes != null) {
      meta.add(Text(
        task.notes!,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: text.bodySmall?.copyWith(color: colors.mutedForeground),
      ));
    }

    return ListTile(
      onTap: onTap,
      dense: true,
      contentPadding: EdgeInsets.only(left: indent ? 40 : 16, right: 8),
      leading: Checkbox(
        value: done,
        onChanged: (_) => onToggle(),
        activeColor: colors.areaTasks,
      ),
      title: Text(
        task.title,
        style: done
            ? text.bodyLarge?.copyWith(
                decoration: TextDecoration.lineThrough,
                color: colors.mutedForeground,
              )
            : null,
      ),
      subtitle: meta.isEmpty
          ? null
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [for (final w in meta) w],
            ),
    );
  }
}

class _SectionLabel extends StatelessWidget {
  const _SectionLabel(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 18, 16, 2),
      child: Text(
        text.toUpperCase(),
        style: LifeText.mono(
          Theme.of(context).textTheme.labelSmall?.copyWith(
                letterSpacing: 1.2,
                color: colors.mutedForeground,
              ),
        ),
      ),
    );
  }
}

class _EmptyLine extends StatelessWidget {
  const _EmptyLine(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 24, 16, 12),
      child: Text(
        text,
        style: LifeText.mono(
          Theme.of(context).textTheme.bodySmall?.copyWith(color: colors.mutedForeground),
        ),
      ),
    );
  }
}

/// Scrollable filler so [RefreshIndicator] still pulls when there's no list.
class _Filler extends StatelessWidget {
  const _Filler({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return ListView(
      children: [
        Padding(
          padding: const EdgeInsets.all(24),
          child: SizedBox(height: 240, child: Center(child: child)),
        ),
      ],
    );
  }
}
