/// Health tab (P2). Shows today's readings, a 30-day window summary, and a card
/// per metric with a chart. The FAB opens the manual log form. Health Connect
/// sync arrives in P2b; until then all data is typed here.
library;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../core/metrics.dart';
import '../../data/services.dart';
import '../auth/session.dart';
import 'health_aggregate.dart';
import 'health_provider.dart';
import 'log_health_screen.dart';
import 'widgets/metric_card.dart';

class HealthScreen extends StatelessWidget {
  const HealthScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (ctx) =>
          HealthProvider(ctx.read<Services>(), ctx.read<SessionController>())..load(),
      child: const _HealthView(),
    );
  }
}

class _HealthView extends StatelessWidget {
  const _HealthView();

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HealthProvider>();
    final tz = context.read<SessionController>().timezone;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Health'),
        actions: [
          IconButton(onPressed: provider.load, icon: const Icon(Icons.refresh)),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openLog(context, provider, tz),
        icon: const Icon(Icons.add),
        label: const Text('Log'),
      ),
      body: RefreshIndicator(
        onRefresh: provider.load,
        child: _body(context, provider),
      ),
    );
  }

  Future<void> _openLog(BuildContext context, HealthProvider provider, String tz) {
    return Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => LogHealthScreen(provider: provider, tz: tz)),
    );
  }

  Widget _body(BuildContext context, HealthProvider p) {
    if (p.loading && p.window == null) {
      return const _Filler(child: CircularProgressIndicator());
    }
    if (p.error != null) {
      return _Filler(child: Text(p.error!, textAlign: TextAlign.center));
    }

    final window = p.window;
    final hasStats = window != null && window.stats.isNotEmpty;

    return ListView(
      padding: const EdgeInsets.only(bottom: 96),
      children: [
        _TodayCard(today: p.today),
        if (window != null && window.activeDays > 0) _WindowSummary(window: window),
        if (hasStats) for (final s in window.stats) MetricCard(stats: s),
        if (!hasStats) const _EmptyHint(),
      ],
    );
  }
}

/// A scrollable filler so [RefreshIndicator] still has something to pull.
class _Filler extends StatelessWidget {
  const _Filler({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return ListView(
      children: [
        Padding(
          padding: const EdgeInsets.all(24),
          child: SizedBox(height: 220, child: Center(child: child)),
        ),
      ],
    );
  }
}

class _EmptyHint extends StatelessWidget {
  const _EmptyHint();

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 40, 24, 24),
      child: Column(
        children: [
          Icon(Icons.favorite_border, size: 40, color: colors.areaHealth),
          const SizedBox(height: 12),
          Text('No health data yet', style: LifeText.display(text.titleLarge)),
          const SizedBox(height: 4),
          Text(
            'Tap Log to record steps, sleep, weight and more.',
            textAlign: TextAlign.center,
            style: LifeText.mono(text.bodySmall?.copyWith(color: colors.mutedForeground)),
          ),
        ],
      ),
    );
  }
}

class _TodayCard extends StatelessWidget {
  const _TodayCard({required this.today});
  final List<HealthSummary> today;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 16, 16, 8),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: colors.card,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: colors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'TODAY',
            style: LifeText.mono(
              text.labelSmall?.copyWith(color: colors.mutedForeground, letterSpacing: 1.2),
            ),
          ),
          const SizedBox(height: 12),
          if (today.isEmpty)
            Text(
              'No readings yet today.',
              style: LifeText.mono(text.bodySmall?.copyWith(color: colors.mutedForeground)),
            )
          else
            Wrap(
              spacing: 22,
              runSpacing: 14,
              children: [for (final s in today) _TodayTile(summary: s)],
            ),
        ],
      ),
    );
  }
}

class _TodayTile extends StatelessWidget {
  const _TodayTile({required this.summary});
  final HealthSummary summary;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          summary.label.toUpperCase(),
          style: LifeText.mono(
            text.labelSmall?.copyWith(color: colors.mutedForeground, letterSpacing: 0.8),
          ),
        ),
        const SizedBox(height: 2),
        Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            Text(formatMetric(summary.metric, summary.value), style: LifeText.display(text.headlineSmall)),
            const SizedBox(width: 4),
            Text(summary.unit, style: LifeText.mono(text.labelSmall?.copyWith(color: colors.mutedForeground))),
          ],
        ),
      ],
    );
  }
}

class _WindowSummary extends StatelessWidget {
  const _WindowSummary({required this.window});
  final HealthWindow window;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Last ${window.days} days · ${window.activeDays} active',
            style: LifeText.mono(text.labelMedium?.copyWith(color: colors.mutedForeground)),
          ),
          if (window.sources.isNotEmpty) ...[
            const SizedBox(height: 4),
            Wrap(
              spacing: 10,
              runSpacing: 2,
              children: [
                for (final s in window.sources)
                  Text(
                    '${s.label} · ${s.readings}',
                    style: LifeText.mono(text.labelSmall?.copyWith(color: colors.mutedForeground)),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
