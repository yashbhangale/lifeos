import 'package:flutter/material.dart';

import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';

/// Temporary screen body used while a feature is still stubbed. Each phase
/// replaces these with the real screens; the area accent keeps the shell looking
/// like the finished monochrome-editorial system in the meantime.
class FeaturePlaceholder extends StatelessWidget {
  const FeaturePlaceholder({
    super.key,
    required this.title,
    required this.icon,
    this.area,
    this.note = 'Coming in a later build phase',
    this.actions,
  });

  final String title;
  final IconData icon;
  final String? area;
  final String note;
  final List<Widget>? actions;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final accent = area == null ? colors.mutedForeground : colors.area(area!);
    return Scaffold(
      appBar: AppBar(title: Text(title), actions: actions),
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 40, color: accent),
            const SizedBox(height: 14),
            Text(title, style: LifeText.display(Theme.of(context).textTheme.headlineSmall)),
            const SizedBox(height: 6),
            Text(
              note,
              style: LifeText.mono(
                Theme.of(context).textTheme.bodySmall?.copyWith(color: colors.mutedForeground),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
