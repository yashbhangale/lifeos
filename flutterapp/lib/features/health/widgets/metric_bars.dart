/// The 30-day bar chart — a flex-div chart (PORT of `metric-bars.tsx`), heights
/// as a percentage of a fixed box. Present days use the area accent; gap days show
/// a 1-unit stub in the border colour so the axis stays legible.
library;

import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../core/theme/colors.dart';
import '../health_aggregate.dart';

class MetricBars extends StatelessWidget {
  const MetricBars({super.key, required this.points, required this.accent, this.height = 112});

  final List<DayPoint> points;
  final Color accent;
  final double height;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    // `Math.max(...values, 1)` — never divide by zero, keep small values visible.
    final maxValue = points.fold<double>(1, (m, p) => math.max(m, p.value));

    return SizedBox(
      height: height,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          for (final p in points)
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 0.5),
                child: Align(
                  alignment: Alignment.bottomCenter,
                  child: FractionallySizedBox(
                    // Present: max(4, value/max*100)%. Missing: a 1% stub.
                    heightFactor:
                        (p.missing ? 1.0 : math.max(4.0, (p.value / maxValue) * 100)) / 100,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: p.missing ? colors.border : accent,
                        borderRadius: BorderRadius.circular(1),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
