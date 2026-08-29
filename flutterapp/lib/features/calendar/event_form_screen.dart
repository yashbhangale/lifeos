/// Create / edit / delete a calendar event. Gathers form values and hands an
/// [EventInput] to [CalendarProvider]; the wrapper does the all-day exclusive-end
/// and timezone math. The calendar target is a dropdown only when creating —
/// events.patch can't move an event between calendars, so on edit the calendar is
/// shown fixed. The provider is passed in explicitly because Navigator.push
/// escapes the provider subtree the list set up.
library;

import 'package:flutter/material.dart';

import '../../core/date.dart';
import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../google/calendar.dart';
import 'calendar_provider.dart';

class EventFormScreen extends StatefulWidget {
  const EventFormScreen({
    super.key,
    required this.provider,
    this.event,
    this.initialDateISO = '',
  });

  final CalendarProvider provider;

  /// Null for "new event"; an event for "edit".
  final CalendarEvent? event;

  /// The day the list was focused on, used as the default date for a new event.
  final String initialDateISO;

  @override
  State<EventFormScreen> createState() => _EventFormScreenState();
}

class _EventFormScreenState extends State<EventFormScreen> {
  late final TextEditingController _title;
  late final TextEditingController _location;
  late final TextEditingController _desc;

  late bool _allDay;
  late String _dateISO;
  late String _endDateISO;
  late String _startTime;
  late String _endTime;
  late String _calendarId;
  late String _calendarName;

  List<CalendarInfo> _calendars = const [];
  bool _saving = false;
  bool _deleting = false;

  bool get _editing => widget.event != null;

  @override
  void initState() {
    super.initState();
    final tz = widget.provider.timezone;
    final e = widget.event;

    if (e != null) {
      final v = eventFormValues(e, tz);
      _title = TextEditingController(text: v.title);
      _location = TextEditingController(text: v.location);
      _desc = TextEditingController(text: v.description);
      _allDay = v.allDay;
      _dateISO = v.date;
      _endDateISO = v.endDate;
      _startTime = v.startTime;
      _endTime = v.endTime;
      _calendarId = e.calendarId;
      _calendarName = e.calendarName;
    } else {
      _title = TextEditingController();
      _location = TextEditingController();
      _desc = TextEditingController();
      _allDay = false;
      _dateISO = widget.initialDateISO.isNotEmpty ? widget.initialDateISO : isoDate(tz);
      _endDateISO = _dateISO;
      _startTime = '09:00';
      _endTime = '10:00';
      _calendarId = 'primary';
      _calendarName = 'Primary';
      _loadCalendars();
    }
  }

  @override
  void dispose() {
    _title.dispose();
    _location.dispose();
    _desc.dispose();
    super.dispose();
  }

  Future<void> _loadCalendars() async {
    final cals = await widget.provider.writableCalendars();
    if (!mounted) return;
    setState(() {
      _calendars = cals;
      // Prefer the primary calendar, else the first writable one; leave the
      // 'primary' alias in place when the list can't be read.
      final primary = cals.where((c) => c.primary).toList();
      if (primary.isNotEmpty) {
        _calendarId = primary.first.id;
        _calendarName = primary.first.name;
      } else if (cals.isNotEmpty) {
        _calendarId = cals.first.id;
        _calendarName = cals.first.name;
      }
    });
  }

  void _toast(String message) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(_editing ? 'Edit event' : 'New event'),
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
            decoration: const InputDecoration(
              labelText: 'Title',
              hintText: 'Team sync',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          _calendarField(),
          const SizedBox(height: 4),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('All day'),
            value: _allDay,
            onChanged: (v) => setState(() => _allDay = v),
          ),
          _DateRow(
            label: _allDay ? 'Date' : 'Start date',
            iso: _dateISO,
            onPick: () => _pickDate(isStart: true),
          ),
          _DateRow(
            label: 'End date',
            iso: _endDateISO,
            onPick: () => _pickDate(isStart: false),
          ),
          if (!_allDay) ...[
            _TimeRow(
              label: 'Start time',
              value: _startTime,
              onPick: () => _pickTime(isStart: true),
            ),
            _TimeRow(
              label: 'End time',
              value: _endTime,
              onPick: () => _pickTime(isStart: false),
            ),
          ],
          const SizedBox(height: 12),
          TextField(
            controller: _location,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(
              labelText: 'Location',
              hintText: 'Optional',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _desc,
            minLines: 2,
            maxLines: 5,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(
              labelText: 'Description',
              hintText: 'Optional',
              border: OutlineInputBorder(),
              alignLabelWithHint: true,
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? 'Saving…' : (_editing ? 'Save changes' : 'Create event')),
          ),
        ],
      ),
    );
  }

  Widget _calendarField() {
    if (_editing) {
      return ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.calendar_today_outlined),
        title: const Text('Calendar'),
        subtitle: Text(_calendarName),
      );
    }
    return DropdownButtonFormField<String>(
      initialValue: _calendarId,
      isExpanded: true,
      decoration: const InputDecoration(
        labelText: 'Calendar',
        border: OutlineInputBorder(),
      ),
      items: _calendarItems(),
      onChanged: (v) {
        if (v == null) return;
        setState(() {
          _calendarId = v;
          final match = _calendars.where((c) => c.id == v).toList();
          _calendarName = match.isNotEmpty ? match.first.name : v;
        });
      },
    );
  }

  List<DropdownMenuItem<String>> _calendarItems() {
    final items = <DropdownMenuItem<String>>[];
    final ids = <String>{};
    for (final c in _calendars) {
      items.add(DropdownMenuItem(value: c.id, child: Text(c.name, overflow: TextOverflow.ellipsis)));
      ids.add(c.id);
    }
    // Guarantee the current selection is always a valid item.
    if (!ids.contains(_calendarId)) {
      items.insert(
        0,
        DropdownMenuItem(value: _calendarId, child: Text(_calendarName, overflow: TextOverflow.ellipsis)),
      );
    }
    return items;
  }

  Future<void> _pickDate({required bool isStart}) async {
    final current = _dateFromISO(isStart ? _dateISO : _endDateISO);
    final picked = await showDatePicker(
      context: context,
      initialDate: current,
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    if (picked == null) return;
    setState(() {
      final iso = _isoFromDate(picked);
      if (isStart) {
        _dateISO = iso;
        // Keep the end on or after the start.
        if (_endDateISO.compareTo(iso) < 0) _endDateISO = iso;
      } else {
        _endDateISO = iso.compareTo(_dateISO) < 0 ? _dateISO : iso;
      }
    });
  }

  Future<void> _pickTime({required bool isStart}) async {
    final picked = await showTimePicker(
      context: context,
      initialTime: _timeFromHHMM(isStart ? _startTime : _endTime),
    );
    if (picked == null) return;
    setState(() {
      if (isStart) {
        _startTime = _hhmmFromTime(picked);
      } else {
        _endTime = _hhmmFromTime(picked);
      }
    });
  }

  Future<void> _save() async {
    if (_title.text.trim().isEmpty) {
      _toast('Give the event a title.');
      return;
    }
    setState(() => _saving = true);

    final input = EventInput(
      calendarId: _calendarId,
      title: _title.text.trim(),
      location: _location.text.trim(),
      description: _desc.text.trim(),
      allDay: _allDay,
      date: _dateISO,
      endDate: _endDateISO,
      startTime: _startTime,
      endTime: _endTime,
      timeZone: widget.provider.timezone,
    );

    final error = _editing
        ? await widget.provider.updateEvent(widget.event!.id, input)
        : await widget.provider.createEvent(input);

    if (!mounted) return;
    setState(() => _saving = false);
    if (error != null) {
      _toast(error);
      return;
    }
    Navigator.of(context).pop();
  }

  Future<void> _delete() async {
    final e = widget.event!;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Delete "${e.title}"?'),
        content: const Text('This removes the event from Google Calendar.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok != true) return;

    setState(() => _deleting = true);
    // Delete against the event's original calendar id, not the form's.
    final error = await widget.provider.deleteEvent(e.calendarId, e.id);
    if (!mounted) return;
    setState(() => _deleting = false);
    if (error != null) {
      _toast(error);
      return;
    }
    Navigator.of(context).pop();
  }
}

class _DateRow extends StatelessWidget {
  const _DateRow({required this.label, required this.iso, required this.onPick});
  final String label;
  final String iso;
  final VoidCallback onPick;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.event_outlined),
      title: Text(label),
      subtitle: Text(iso.isEmpty ? '—' : formatISODateFull(iso)),
      trailing: TextButton(onPressed: onPick, child: const Text('Pick')),
    );
  }
}

class _TimeRow extends StatelessWidget {
  const _TimeRow({required this.label, required this.value, required this.onPick});
  final String label;
  final String value;
  final VoidCallback onPick;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.schedule_outlined),
      title: Text(label),
      subtitle: Text(value, style: LifeText.mono(Theme.of(context).textTheme.bodyMedium)),
      trailing: TextButton(onPressed: onPick, child: const Text('Pick')),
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

TimeOfDay _timeFromHHMM(String hhmm) {
  final parts = hhmm.split(':');
  final h = int.tryParse(parts.isNotEmpty ? parts[0] : '') ?? 9;
  final m = int.tryParse(parts.length > 1 ? parts[1] : '') ?? 0;
  return TimeOfDay(hour: h.clamp(0, 23), minute: m.clamp(0, 59));
}

String _hhmmFromTime(TimeOfDay t) => '${_pad2(t.hour)}:${_pad2(t.minute)}';

// _lifeColorsUnused: keep the colors import meaningful for future accenting.
// ignore: unused_element
Color _accent(BuildContext context) => context.lifeColors.areaCalendar;
