/// A single goal in the list: title, category + target-date tags, a progress
/// slider (drag to set), and an overflow menu (edit / complete-reopen / delete).
/// Completed goals show a static full bar instead of a slider.
library;

import 'package:flutter/material.dart';

import '../../../core/date.dart';
import '../../../core/theme/colors.dart';
import '../../../core/theme/typography.dart';
import '../../../data/db/models/goal.dart';
import '../goal_categories.dart';

class GoalRowCard extends StatefulWidget {
  const GoalRowCard({
    super.key,
    required this.goal,
    required this.tz,
    required this.onProgress,
    required this.onEdit,
    required this.onComplete,
    required this.onReopen,
    required this.onDelete,
  });

  final GoalRow goal;
  final String tz;
  final ValueChanged<int> onProgress;
  final VoidCallback onEdit;
  final VoidCallback onComplete;
  final VoidCallback onReopen;
  final VoidCallback onDelete;

  @override
  State<GoalRowCard> createState() => _GoalRowCardState();
}

class _GoalRowCardState extends State<GoalRowCard> {
  /// Non-null only while the user is actively dragging, so the label tracks the
  /// thumb before the write lands.
  double? _dragValue;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    final goal = widget.goal;
    final completed = goal.status == 'completed';
    final shown = (_dragValue ?? goal.progress.toDouble()).round();

    return Container(
      margin: const EdgeInsets.fromLTRB(16, 6, 16, 6),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: colors.card,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: colors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Text(
                  goal.title,
                  style: LifeText.display(text.titleMedium).copyWith(
                    decoration: completed ? TextDecoration.lineThrough : null,
                    color: completed ? colors.mutedForeground : null,
                  ),
                ),
              ),
              _Menu(completed: completed, widget: widget),
            ],
          ),
          if (goal.description != null && goal.description!.trim().isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              goal.description!.trim(),
              style: LifeText.sans(text.bodySmall?.copyWith(color: colors.mutedForeground)),
            ),
          ],
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              _Tag(label: capitalize(goal.category)),
              if (goal.targetDate != null)
                _Tag(
                  label: formatMonthYear(goal.targetDate!, widget.tz),
                  icon: Icons.flag_outlined,
                ),
            ],
          ),
          const SizedBox(height: 12),
          if (completed)
            Row(
              children: [
                const Expanded(child: _Bar(value: 100)),
                const SizedBox(width: 10),
                Text('100%', style: LifeText.mono(text.labelMedium)),
              ],
            )
          else
            Row(
              children: [
                Expanded(
                  child: SliderTheme(
                    data: SliderTheme.of(context).copyWith(
                      trackHeight: 4,
                      overlayShape: const RoundSliderOverlayShape(overlayRadius: 14),
                    ),
                    child: Slider(
                      value: shown.toDouble(),
                      max: 100,
                      divisions: 20,
                      label: '$shown%',
                      activeColor: colors.areaGoals,
                      onChanged: (v) => setState(() => _dragValue = v),
                      onChangeEnd: (v) {
                        setState(() => _dragValue = null);
                        widget.onProgress(v.round());
                      },
                    ),
                  ),
                ),
                SizedBox(
                  width: 44,
                  child: Text(
                    '$shown%',
                    textAlign: TextAlign.right,
                    style: LifeText.mono(text.labelMedium),
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class _Menu extends StatelessWidget {
  const _Menu({required this.completed, required this.widget});
  final bool completed;
  final GoalRowCard widget;

  @override
  Widget build(BuildContext context) {
    return PopupMenuButton<String>(
      icon: const Icon(Icons.more_vert, size: 20),
      onSelected: (value) {
        switch (value) {
          case 'edit':
            widget.onEdit();
          case 'complete':
            widget.onComplete();
          case 'reopen':
            widget.onReopen();
          case 'delete':
            widget.onDelete();
        }
      },
      itemBuilder: (_) => [
        const PopupMenuItem(value: 'edit', child: Text('Edit')),
        if (completed)
          const PopupMenuItem(value: 'reopen', child: Text('Reopen'))
        else
          const PopupMenuItem(value: 'complete', child: Text('Mark complete')),
        const PopupMenuItem(value: 'delete', child: Text('Delete')),
      ],
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag({required this.label, this.icon});
  final String label;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: colors.muted,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: colors.border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 12, color: colors.mutedForeground),
            const SizedBox(width: 4),
          ],
          Text(
            label,
            style: LifeText.mono(text.labelSmall?.copyWith(color: colors.mutedForeground)),
          ),
        ],
      ),
    );
  }
}

/// Static progress bar for completed goals (no interaction).
class _Bar extends StatelessWidget {
  const _Bar({required this.value});
  final double value;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    return ClipRRect(
      borderRadius: BorderRadius.circular(999),
      child: LinearProgressIndicator(
        value: (value / 100).clamp(0.0, 1.0),
        minHeight: 6,
        backgroundColor: colors.muted,
        valueColor: AlwaysStoppedAnimation(colors.areaGoals),
      ),
    );
  }
}
