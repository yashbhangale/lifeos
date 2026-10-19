/// Goals tab (P2, local-only SQLite). Active goals first (least-progressed on
/// top), then a collapsed-feeling "Completed" section. The FAB and each row's
/// menu open the goal form. Progress edits write straight through the slider.
library;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../data/db/models/goal.dart';
import '../../data/services.dart';
import '../auth/session.dart';
import 'goal_form_screen.dart';
import 'goals_provider.dart';
import 'widgets/goal_row.dart';

class GoalsScreen extends StatelessWidget {
  const GoalsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (ctx) =>
          GoalsProvider(ctx.read<Services>(), ctx.read<SessionController>())..load(),
      child: const _GoalsView(),
    );
  }
}

class _GoalsView extends StatelessWidget {
  const _GoalsView();

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<GoalsProvider>();
    final tz = context.read<SessionController>().timezone;

    return Scaffold(
      appBar: AppBar(title: const Text('Goals')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openForm(context, provider),
        icon: const Icon(Icons.add),
        label: const Text('New goal'),
      ),
      body: RefreshIndicator(
        onRefresh: provider.load,
        child: _body(context, provider, tz),
      ),
    );
  }

  Future<void> _openForm(BuildContext context, GoalsProvider provider, {GoalRow? goal}) {
    return Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => GoalFormScreen(provider: provider, goal: goal)),
    );
  }

  Widget _body(BuildContext context, GoalsProvider p, String tz) {
    if (p.loading && p.active.isEmpty && p.completed.isEmpty) {
      return const _Filler(child: CircularProgressIndicator());
    }
    if (p.error != null) {
      return _Filler(child: Text(p.error!, textAlign: TextAlign.center));
    }
    if (p.active.isEmpty && p.completed.isEmpty) {
      return const _Filler(child: _Empty());
    }

    return ListView(
      padding: const EdgeInsets.only(top: 8, bottom: 96),
      children: [
        _Header(active: p.active.length, completed: p.completed.length),
        for (final g in p.active)
          GoalRowCard(
            goal: g,
            tz: tz,
            onProgress: (v) => p.setProgress(g, v),
            onEdit: () => _openForm(context, p, goal: g),
            onComplete: () => p.complete(g),
            onReopen: () => p.reopen(g),
            onDelete: () => _confirmDelete(context, p, g),
          ),
        if (p.completed.isNotEmpty) const _SectionLabel('Completed'),
        for (final g in p.completed)
          GoalRowCard(
            goal: g,
            tz: tz,
            onProgress: (v) => p.setProgress(g, v),
            onEdit: () => _openForm(context, p, goal: g),
            onComplete: () => p.complete(g),
            onReopen: () => p.reopen(g),
            onDelete: () => _confirmDelete(context, p, g),
          ),
      ],
    );
  }

  Future<void> _confirmDelete(BuildContext context, GoalsProvider p, GoalRow goal) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Delete "${goal.title}"?'),
        content: const Text('This removes the goal from this device.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok == true) await p.delete(goal);
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.active, required this.completed});
  final int active;
  final int completed;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
      child: Text(
        '$active active · $completed completed',
        style: LifeText.mono(text.labelMedium?.copyWith(color: colors.mutedForeground)),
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
      padding: const EdgeInsets.fromLTRB(16, 18, 16, 6),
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

class _Empty extends StatelessWidget {
  const _Empty();

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(Icons.flag_outlined, size: 40, color: colors.areaGoals),
        const SizedBox(height: 12),
        Text('No goals yet', style: LifeText.display(text.titleLarge)),
        const SizedBox(height: 4),
        Text(
          'Tap New goal to set your first one.',
          textAlign: TextAlign.center,
          style: LifeText.mono(text.bodySmall?.copyWith(color: colors.mutedForeground)),
        ),
      ],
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
