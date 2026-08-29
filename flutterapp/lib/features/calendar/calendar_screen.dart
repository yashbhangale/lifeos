/// Calendar — a sub-route of the Home branch (P4, live Google Calendar). A day
/// view with prev/next navigation sits above a rolling 7-day agenda; the FAB and
/// each event open the event form. All reads are live (caching arrives in P6),
/// so a pull-to-refresh re-hits Google.
library;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/date.dart';
import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../data/services.dart';
import '../../google/calendar.dart';
import '../auth/session.dart';
import '../common/reconnect_banner.dart';
import 'calendar_provider.dart';
import 'event_form_screen.dart';

class CalendarScreen extends StatelessWidget {
  const CalendarScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (ctx) =>
          CalendarProvider(ctx.read<Services>(), ctx.read<SessionController>())..load(),
      child: const _CalendarView(),
    );
  }
}

class _CalendarView extends StatelessWidget {
  const _CalendarView();

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<CalendarProvider>();
    final tz = provider.timezone;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Calendar'),
        actions: [
          IconButton(
            tooltip: 'Today',
            onPressed: provider.goToToday,
            icon: const Icon(Icons.today_outlined),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openForm(context, provider),
        icon: const Icon(Icons.add),
        label: const Text('New event'),
      ),
      body: Column(
        children: [
          _DayNav(provider),
          if (provider.needsReconnect)
            ReconnectBanner(
              message: 'Reconnect Google to see your calendar.',
              onReconnect: () async {
                await context.read<SessionController>().signInWithGoogle();
                await provider.load();
              },
            ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: provider.load,
              child: _body(context, provider, tz),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _openForm(BuildContext context, CalendarProvider provider,
      {CalendarEvent? event}) {
    return Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => EventFormScreen(
          provider: provider,
          event: event,
          initialDateISO: provider.dayISO,
        ),
      ),
    );
  }

  Widget _body(BuildContext context, CalendarProvider p, String tz) {
    if (p.loading && p.dayEvents.isEmpty && p.agenda.isEmpty) {
      return const _Filler(child: CircularProgressIndicator());
    }
    if (p.error != null) {
      return _Filler(child: Text(p.error!, textAlign: TextAlign.center));
    }

    return ListView(
      padding: const EdgeInsets.only(top: 4, bottom: 96),
      children: [
        if (p.dayEvents.isEmpty)
          const _EmptyLine('Nothing scheduled on this day')
        else
          for (final e in p.dayEvents)
            _EventTile(event: e, tz: tz, onTap: () => _openForm(context, p, event: e)),
        const _SectionLabel('Next 7 days'),
        for (final day in p.agenda)
          _AgendaDay(day: day, tz: tz, onTap: (e) => _openForm(context, p, event: e)),
        const SizedBox(height: 24),
      ],
    );
  }
}

/// The day-navigation header: chevrons around the focused date, with a mono
/// relative tag (Today / Tomorrow / Yesterday) when one applies.
class _DayNav extends StatelessWidget {
  const _DayNav(this.provider);
  final CalendarProvider provider;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    final iso = provider.dayISO;
    final today = isoDate(provider.timezone);
    final relative = iso.isEmpty
        ? null
        : iso == today
            ? 'Today'
            : iso == shiftISODate(today, 1)
                ? 'Tomorrow'
                : iso == shiftISODate(today, -1)
                    ? 'Yesterday'
                    : null;

    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 4, 4, 6),
      child: Row(
        children: [
          IconButton(
            tooltip: 'Previous day',
            onPressed: provider.previousDay,
            icon: const Icon(Icons.chevron_left),
          ),
          Expanded(
            child: Column(
              children: [
                if (relative != null)
                  Text(
                    relative.toUpperCase(),
                    style: LifeText.mono(text.labelSmall?.copyWith(
                      color: colors.areaCalendar,
                      letterSpacing: 1.4,
                    )),
                  ),
                Text(
                  iso.isEmpty ? '' : formatISODateLong(iso),
                  textAlign: TextAlign.center,
                  style: LifeText.display(text.titleMedium),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: 'Next day',
            onPressed: provider.nextDay,
            icon: const Icon(Icons.chevron_right),
          ),
        ],
      ),
    );
  }
}

class _AgendaDay extends StatelessWidget {
  const _AgendaDay({required this.day, required this.tz, required this.onTap});
  final EventDay day;
  final String tz;
  final void Function(CalendarEvent) onTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 2),
          child: Text(
            formatISODateShort(day.date),
            style: LifeText.mono(text.labelMedium?.copyWith(color: colors.mutedForeground)),
          ),
        ),
        if (day.events.isEmpty)
          const _EmptyLine('—', dense: true)
        else
          for (final e in day.events)
            _EventTile(event: e, tz: tz, onTap: () => onTap(e)),
      ],
    );
  }
}

class _EventTile extends StatelessWidget {
  const _EventTile({required this.event, required this.tz, required this.onTap});
  final CalendarEvent event;
  final String tz;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    final meta = <String>[
      _eventTimeLabel(event, tz),
      if (event.location != null && event.location!.isNotEmpty) event.location!,
      event.calendarName,
    ].where((s) => s.isNotEmpty).join('  ·  ');

    return ListTile(
      onTap: onTap,
      dense: true,
      leading: Icon(
        event.allDay ? Icons.event_available_outlined : Icons.schedule_outlined,
        color: colors.areaCalendar,
        size: 22,
      ),
      title: Text(event.title, maxLines: 2, overflow: TextOverflow.ellipsis),
      subtitle: Text(
        meta,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: LifeText.mono(text.bodySmall?.copyWith(color: colors.mutedForeground)),
      ),
      trailing: event.writable ? const Icon(Icons.chevron_right, size: 18) : null,
    );
  }
}

/// `09:30 – 10:30`, `All day`, or the bare start when there's no end.
String _eventTimeLabel(CalendarEvent e, String tz) {
  if (e.allDay) return 'All day';
  final start = e.start != null ? DateTime.tryParse(e.start!) : null;
  if (start == null) return '';
  final s = formatTime(start, tz);
  final end = e.end != null ? DateTime.tryParse(e.end!) : null;
  return end == null ? s : '$s – ${formatTime(end, tz)}';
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
  const _EmptyLine(this.text, {this.dense = false});
  final String text;
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, dense ? 2 : 12, 16, dense ? 6 : 12),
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
