/// One metric's card on the Health page: headline figure, trend badge, a four-up
/// stat grid, the 30-day chart, and a footer with the last reading and sources.
/// PORT of the per-metric block in `health/page.tsx` + `metric-card`.
library;

import 'package:flutter/material.dart';

import '../../../core/date.dart';
import '../../../core/metrics.dart';
import '../../../core/theme/colors.dart';
import '../../../core/theme/typography.dart';
import '../health_aggregate.dart';
import 'metric_bars.dart';

class MetricCard extends StatelessWidget {
  const MetricCard({super.key, required this.stats});

  final MetricStats stats;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    final accent = colors.areaHealth;
    // Cumulative metrics headline a total; readings headline their average.
    final cumulative = stats.total != null;
    final headline = cumulative ? stats.total! : stats.average;

    return Container(
      margin: const EdgeInsets.fromLTRB(16, 8, 16, 8),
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
            children: [
              Container(
                width: 8,
                height: 8,
                decoration: BoxDecoration(color: accent, shape: BoxShape.circle),
              ),
              const SizedBox(width: 8),
              Text(stats.label, style: LifeText.display(text.titleMedium)),
              const Spacer(),
              if (stats.trend != null) _TrendBadge(metric: stats.metric, trend: stats.trend!),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            crossAxisAlignment: CrossAxisAlignment.baseline,
            textBaseline: TextBaseline.alphabetic,
            children: [
              Text(formatMetric(stats.metric, headline), style: LifeText.display(text.headlineMedium)),
              const SizedBox(width: 6),
              Padding(
                padding: const EdgeInsets.only(bottom: 3),
                child: Text(
                  stats.unit,
                  style: LifeText.mono(text.bodySmall?.copyWith(color: colors.mutedForeground)),
                ),
              ),
            ],
          ),
          Text(
            cumulative
                ? '30-day total · ${stats.daysWithData} days with data'
                : 'Average · ${stats.daysWithData} days with data',
            style: LifeText.mono(text.labelSmall?.copyWith(color: colors.mutedForeground)),
          ),
          const SizedBox(height: 14),
          MetricBars(points: stats.points, accent: accent),
          const SizedBox(height: 14),
          _StatGrid(stats: stats),
          if (stats.latest != null) ...[
            const SizedBox(height: 12),
            Text(
              _footer(stats),
              style: LifeText.mono(text.labelSmall?.copyWith(color: colors.mutedForeground)),
            ),
          ],
        ],
      ),
    );
  }

  String _footer(MetricStats s) {
    final last = 'Last ${formatMetric(s.metric, s.latest!.value)} ${s.unit}'
        ' · ${formatISODateCompact(s.latest!.date)}';
    if (s.sources.isEmpty) return last;
    return '$last · ${s.sources.map(sourceLabel).join(", ")}';
  }
}

/// The `+/-N%` pill, coloured by whether the change is an improvement for this
/// metric (higher-is-better vs lower-is-better).
class _TrendBadge extends StatelessWidget {
  const _TrendBadge({required this.metric, required this.trend});

  final String metric;
  final double trend;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final higherIsBetter = kHigherIsBetter.contains(metric);
    final improving = trend == 0 ? null : (higherIsBetter ? trend > 0 : trend < 0);
    final color = improving == null
        ? colors.mutedForeground
        : (improving ? colors.success : colors.warning);
    final arrow = trend > 0 ? '▲' : (trend < 0 ? '▼' : '–');

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        '$arrow ${trend.abs().toStringAsFixed(0)}%',
        style: LifeText.mono(
          Theme.of(context).textTheme.labelSmall?.copyWith(color: color, fontWeight: FontWeight.w600),
        ),
      ),
    );
  }
}

class _StatGrid extends StatelessWidget {
  const _StatGrid({required this.stats});

  final MetricStats stats;

  @override
  Widget build(BuildContext context) {
    String fmt(double? v) => v == null ? '—' : formatMetric(stats.metric, v);
    final items = <(String, String)>[
      ('Today', fmt(stats.today)),
      ('Daily avg', fmt(stats.average)),
      ('Best', fmt(stats.best.value)),
      ('Lowest', fmt(stats.worst.value)),
    ];
    return Row(
      children: [for (final it in items) Expanded(child: _Stat(label: it.$1, value: it.$2))],
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(value, style: LifeText.mono(text.titleSmall)),
        Text(
          label.toUpperCase(),
          style: LifeText.mono(
            text.labelSmall?.copyWith(color: colors.mutedForeground, letterSpacing: 0.8),
          ),
        ),
      ],
    );
  }
}
