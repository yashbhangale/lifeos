/// Settings tab. Local fields (identity, general prefs, AI provider config) plus,
/// as of P4, the Google-derived **Sources** section — which calendars feed the day
/// view and which Google Tasks list backs the Tasks tab. Keeps the P1 developer
/// link to the `date.dart` checks and the disconnect flow.
library;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../data/services.dart';
import '../../google/calendar.dart';
import '../../google/client.dart';
import '../../google/tasks.dart';
import '../auth/session.dart';
import '../dev/date_checks_screen.dart';
import 'settings_repository.dart';

/// Timezones offered in the picker. The user's current zone is added on top if
/// it isn't already here, so a value set elsewhere is never lost.
const List<String> kCommonTimezones = [
  'Asia/Kolkata',
  'UTC',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Los_Angeles',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late final SessionController _session = context.read<SessionController>();
  late final SettingsRepository _repo =
      SettingsRepository(context.read<Services>(), _session);

  late String _timezone;
  late String _theme;
  late String _aiProvider;
  late final TextEditingController _model;
  late final TextEditingController _baseUrl;
  final TextEditingController _key = TextEditingController();

  bool _hasKey = false;
  bool _savingGeneral = false;
  bool _savingAI = false;

  @override
  void initState() {
    super.initState();
    final s = _session.settings;
    _timezone = _session.timezone;
    _theme = s?.theme ?? 'system';
    _aiProvider = s?.aiProvider ?? '';
    _model = TextEditingController(text: s?.aiModel ?? '');
    _baseUrl = TextEditingController(text: s?.aiBaseUrl ?? '');
    _refreshHasKey();
  }

  @override
  void dispose() {
    _model.dispose();
    _baseUrl.dispose();
    _key.dispose();
    super.dispose();
  }

  Future<void> _refreshHasKey() async {
    final has = await _repo.hasAIKey();
    if (mounted) setState(() => _hasKey = has);
  }

  void _toast(String message) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<SessionController>();
    final user = session.user;

    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(
        children: [
          const SizedBox(height: 8),
          const _SectionLabel('Account'),
          ListTile(
            leading: const Icon(Icons.person_outline),
            title: Text(user?.name ?? user?.email ?? 'Not signed in'),
            subtitle: user == null ? null : Text(user.email),
          ),
          const Divider(height: 1),

          const _SectionLabel('Preferences'),
          ListTile(
            leading: const Icon(Icons.public),
            title: const Text('Timezone'),
            subtitle: Text(_timezone),
            trailing: const Icon(Icons.chevron_right),
            onTap: _pickTimezone,
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
            child: Row(
              children: [
                const Icon(Icons.brightness_6_outlined, size: 20),
                const SizedBox(width: 12),
                Expanded(
                  child: SegmentedButton<String>(
                    segments: const [
                      ButtonSegment(value: 'system', label: Text('System')),
                      ButtonSegment(value: 'light', label: Text('Light')),
                      ButtonSegment(value: 'dark', label: Text('Dark')),
                    ],
                    selected: {_theme},
                    onSelectionChanged: (s) => setState(() => _theme = s.first),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: Align(
              alignment: Alignment.centerRight,
              child: FilledButton(
                onPressed: _savingGeneral ? null : _saveGeneral,
                child: Text(_savingGeneral ? 'Saving…' : 'Save preferences'),
              ),
            ),
          ),
          const Divider(height: 1),

          if (user != null) ...[
            const _SectionLabel('Sources'),
            _SourcesSection(
              repo: _repo,
              services: context.read<Services>(),
              session: _session,
            ),
            const Divider(height: 1),
          ],

          const _SectionLabel('AI assistant'),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
            child: DropdownButtonFormField<String>(
              initialValue: _aiProvider,
              decoration: const InputDecoration(
                labelText: 'Provider',
                border: OutlineInputBorder(),
              ),
              items: [
                for (final id in kAiProviders)
                  DropdownMenuItem(value: id, child: Text(aiProviderLabel(id))),
              ],
              onChanged: (v) => setState(() => _aiProvider = v ?? ''),
            ),
          ),
          if (_aiProvider.isNotEmpty) ...[
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
              child: TextField(
                controller: _model,
                decoration: InputDecoration(
                  labelText: 'Model',
                  hintText: _aiProvider == 'gemini' ? 'gemini-3.5-flash' : 'e.g. gpt-4o-mini',
                  border: const OutlineInputBorder(),
                ),
              ),
            ),
            if (_aiProvider == 'openai-compatible')
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
                child: TextField(
                  controller: _baseUrl,
                  keyboardType: TextInputType.url,
                  decoration: const InputDecoration(
                    labelText: 'Base URL',
                    hintText: 'https://openrouter.ai/api/v1',
                    helperText: 'Required for OpenAI-compatible providers.',
                    border: OutlineInputBorder(),
                  ),
                ),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
              child: TextField(
                controller: _key,
                obscureText: true,
                decoration: InputDecoration(
                  labelText: 'API key',
                  hintText: _hasKey ? 'A key is saved · leave blank to keep it' : 'Paste your key',
                  border: const OutlineInputBorder(),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
              child: Row(
                children: [
                  if (_hasKey)
                    TextButton.icon(
                      onPressed: _removeKey,
                      icon: const Icon(Icons.key_off_outlined, size: 18),
                      label: const Text('Remove key'),
                    ),
                  const Spacer(),
                  FilledButton(
                    onPressed: _savingAI ? null : _saveAI,
                    child: Text(_savingAI ? 'Saving…' : 'Save AI'),
                  ),
                ],
              ),
            ),
          ],
          const Divider(height: 1),

          const _SectionLabel('Developer'),
          ListTile(
            leading: const Icon(Icons.rule),
            title: const Text('date.dart checks'),
            subtitle: const Text('Timezone / DST assertions'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute(builder: (_) => const DateChecksScreen()),
            ),
          ),
          const Divider(height: 1),
          const SizedBox(height: 8),
          ListTile(
            leading: Icon(Icons.logout, color: Theme.of(context).colorScheme.error),
            title: Text(
              'Disconnect',
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
            onTap: () => _confirmSignOut(session),
          ),
          const SizedBox(height: 24),
        ],
      ),
    );
  }

  Future<void> _pickTimezone() async {
    final options = <String>{_timezone, ...kCommonTimezones}.toList();
    final picked = await showDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: const Text('Timezone'),
        children: [
          for (final tz in options)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(ctx, tz),
              child: Row(
                children: [
                  SizedBox(
                    width: 24,
                    child: tz == _timezone ? const Icon(Icons.check, size: 20) : null,
                  ),
                  const SizedBox(width: 12),
                  Expanded(child: Text(tz)),
                ],
              ),
            ),
        ],
      ),
    );
    if (picked != null) setState(() => _timezone = picked);
  }

  Future<void> _saveGeneral() async {
    setState(() => _savingGeneral = true);
    final error = await _repo.saveGeneral(timezone: _timezone, theme: _theme);
    if (!mounted) return;
    setState(() => _savingGeneral = false);
    _toast(error ?? 'Saved.');
  }

  Future<void> _saveAI() async {
    setState(() => _savingAI = true);
    final error = await _repo.saveAI(
      provider: _aiProvider,
      model: _model.text,
      baseUrl: _baseUrl.text,
      apiKey: _key.text,
    );
    if (!mounted) return;
    setState(() => _savingAI = false);
    if (error != null) {
      _toast(error);
      return;
    }
    _key.clear();
    await _refreshHasKey();
    _toast('Saved.');
  }

  Future<void> _removeKey() async {
    await _repo.clearAIKey();
    if (!mounted) return;
    await _refreshHasKey();
    _toast('Key removed.');
  }

  Future<void> _confirmSignOut(SessionController session) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Disconnect?'),
        content: const Text(
          'This revokes Google access and erases all local data on this device.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Disconnect')),
        ],
      ),
    );
    if (ok == true) await session.signOut();
  }
}

class _SectionLabel extends StatelessWidget {
  const _SectionLabel(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 6),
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

/// The Google-derived source selection. Live-loads the account's calendars and
/// task lists so the user can pick from real names; if that fetch fails (no
/// Drive/Tasks scope yet, offline, or a stale grant) it degrades to plain ID text
/// fields so the fields are still editable. Writes through
/// [SettingsRepository.saveSources].
class _SourcesSection extends StatefulWidget {
  const _SourcesSection({
    required this.repo,
    required this.services,
    required this.session,
  });

  final SettingsRepository repo;
  final Services services;
  final SessionController session;

  @override
  State<_SourcesSection> createState() => _SourcesSectionState();
}

class _SourcesSectionState extends State<_SourcesSection> {
  late final CalendarApi _calendarApi = CalendarApi(widget.services.google);
  late final TasksApi _tasksApi = TasksApi(widget.services.google);

  /// Selected calendar ids in stored form. The literal `'primary'` is swapped for
  /// the real primary id once the calendar list loads, so checkbox matching is a
  /// plain `contains`.
  late Set<String> _calendarIds;

  /// Null means "the account's default task list".
  String? _taskListId;

  /// Null until a successful fetch. Null after a failure ⇒ show the text fallback.
  List<CalendarInfo>? _calendars;
  List<TaskList>? _taskLists;

  bool _loading = true;
  bool _saving = false;
  String? _loadError;

  // Fallbacks used only when the live lists can't be fetched.
  late final TextEditingController _calendarIdsField;
  late final TextEditingController _taskListIdField;

  @override
  void initState() {
    super.initState();
    final s = widget.session.settings;
    _calendarIds = {...?s?.calendarIdList};
    if (_calendarIds.isEmpty) _calendarIds.add('primary');
    _taskListId = s?.taskListId;
    _calendarIdsField = TextEditingController(text: _calendarIds.join(', '));
    _taskListIdField = TextEditingController(text: _taskListId ?? '');
    _load();
  }

  @override
  void dispose() {
    _calendarIdsField.dispose();
    _taskListIdField.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });

    // Loaded independently so one failing scope doesn't blank the other list or
    // leave an unawaited future to reject in the zone.
    List<CalendarInfo>? calendars;
    List<TaskList>? lists;
    String? error;

    try {
      calendars = await _calendarApi.calendarList();
    } on GoogleApiException catch (e) {
      error = e.message;
    } catch (e) {
      error = '$e';
    }

    try {
      lists = await _tasksApi.taskLists();
    } on GoogleApiException catch (e) {
      error ??= e.message;
    } catch (e) {
      error ??= '$e';
    }

    if (!mounted) return;
    setState(() {
      _calendars = calendars;
      _taskLists = lists;
      _loadError = error;
      _loading = false;
      // Normalise 'primary' → the real id now that we know it.
      if (calendars != null && _calendarIds.contains('primary')) {
        for (final c in calendars) {
          if (c.primary) {
            _calendarIds
              ..remove('primary')
              ..add(c.id);
            break;
          }
        }
      }
    });
  }

  void _toggleCalendar(String id, bool on) {
    setState(() {
      if (on) {
        _calendarIds.add(id);
      } else {
        _calendarIds.remove(id);
      }
    });
  }

  List<DropdownMenuItem<String>> _taskItems() {
    final items = <DropdownMenuItem<String>>[
      const DropdownMenuItem(value: '', child: Text('Default list')),
    ];
    final seen = <String>{};
    for (final l in _taskLists!) {
      items.add(DropdownMenuItem(value: l.id, child: Text(l.title)));
      seen.add(l.id);
    }
    // Guarantee the current value is representable so the dropdown never asserts.
    final current = _taskListId;
    if (current != null && current.isNotEmpty && !seen.contains(current)) {
      items.add(DropdownMenuItem(value: current, child: Text('Selected list ($current)')));
    }
    return items;
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    final calendarIds = _calendars != null ? _calendarIds.join(',') : _calendarIdsField.text;
    final taskListId = _taskLists != null ? _taskListId : _taskListIdField.text;

    final error = await widget.repo.saveSources(
      calendarIds: calendarIds,
      taskListId: taskListId,
    );
    if (!mounted) return;
    setState(() => _saving = false);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(error ?? 'Sources saved.')),
    );
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;

    if (_loading) {
      return const Padding(
        padding: EdgeInsets.fromLTRB(16, 8, 16, 8),
        child: Row(
          children: [
            SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
            SizedBox(width: 12),
            Text('Loading your calendars and lists…'),
          ],
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (_loadError != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: Text(
              "Couldn't load your live lists ($_loadError). You can still enter IDs by hand.",
              style: text.bodySmall?.copyWith(color: colors.mutedForeground),
            ),
          ),

        // Calendars.
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 2),
          child: Text('Calendars', style: text.labelLarge),
        ),
        if (_calendars != null && _calendars!.isNotEmpty)
          ..._calendars!.map(
            (c) => CheckboxListTile(
              dense: true,
              controlAffinity: ListTileControlAffinity.leading,
              activeColor: colors.areaCalendar,
              value: _calendarIds.contains(c.id),
              onChanged: (v) => _toggleCalendar(c.id, v ?? false),
              title: Text(c.name, maxLines: 1, overflow: TextOverflow.ellipsis),
              subtitle: c.writable ? null : const Text('Read-only'),
            ),
          )
        else
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
            child: TextField(
              controller: _calendarIdsField,
              decoration: const InputDecoration(
                labelText: 'Calendar IDs',
                helperText: 'Comma-separated. Blank falls back to your primary calendar.',
                border: OutlineInputBorder(),
              ),
            ),
          ),

        // Task list.
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 2),
          child: Text('Tasks list', style: text.labelLarge),
        ),
        if (_taskLists != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
            child: DropdownButtonFormField<String>(
              initialValue: _taskListId ?? '',
              decoration: const InputDecoration(
                labelText: 'List',
                border: OutlineInputBorder(),
              ),
              items: _taskItems(),
              onChanged: (v) => setState(
                () => _taskListId = (v == null || v.isEmpty) ? null : v,
              ),
            ),
          )
        else
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
            child: TextField(
              controller: _taskListIdField,
              decoration: const InputDecoration(
                labelText: 'Task list ID',
                helperText: 'Blank uses your default list.',
                border: OutlineInputBorder(),
              ),
            ),
          ),

        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: Align(
            alignment: Alignment.centerRight,
            child: FilledButton(
              onPressed: _saving ? null : _save,
              child: Text(_saving ? 'Saving…' : 'Save sources'),
            ),
          ),
        ),
      ],
    );
  }
}
