/// The manual health log form (PORT of `log-form.tsx`): one number field per
/// metric plus a date, all seven at once — no metric dropdown, no unit or source
/// field (units come from the metric, source is always `manual`). Only filled
/// fields are written; re-logging a day overwrites via the unique key.
library;

import 'package:flutter/material.dart';

import '../../core/date.dart';
import '../../core/metrics.dart';
import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import 'health_provider.dart';

class LogHealthScreen extends StatefulWidget {
  const LogHealthScreen({super.key, required this.provider, required this.tz});

  final HealthProvider provider;
  final String tz;

  @override
  State<LogHealthScreen> createState() => _LogHealthScreenState();
}

class _LogHealthScreenState extends State<LogHealthScreen> {
  late final Map<String, TextEditingController> _controllers = {
    for (final f in metricFields) f.metric: TextEditingController(),
  };
  late String _dateISO = isoDate(widget.tz);
  bool _saving = false;

  @override
  void dispose() {
    for (final c in _controllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  DateTime _parseISO(String iso) {
    final p = iso.split('-').map(int.parse).toList();
    return DateTime(p[0], p[1], p[2]);
  }

  String _formatPicked(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _parseISO(_dateISO),
      firstDate: DateTime(2000),
      // The user's local "today" — you can't log the future.
      lastDate: _parseISO(isoDate(widget.tz)),
    );
    if (picked != null) setState(() => _dateISO = _formatPicked(picked));
  }

  Future<void> _save() async {
    final fields = {for (final e in _controllers.entries) e.key: e.value.text};
    setState(() => _saving = true);
    final result = await widget.provider.submitLog(_dateISO, fields);
    if (!mounted) return;
    setState(() => _saving = false);

    final messenger = ScaffoldMessenger.of(context);
    if (result.ok) {
      messenger.showSnackBar(SnackBar(
        content: Text('Logged ${result.count} ${result.count == 1 ? "reading" : "readings"}.'),
      ));
      Navigator.of(context).pop();
    } else {
      messenger.showSnackBar(SnackBar(content: Text(result.error!)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;

    return Scaffold(
      appBar: AppBar(title: const Text('Log health')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.event_outlined),
            title: const Text('Date'),
            subtitle: Text(formatISODateLong(_dateISO)),
            trailing: TextButton(onPressed: _pickDate, child: const Text('Change')),
          ),
          const Divider(height: 24),
          for (final f in metricFields)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: TextField(
                controller: _controllers[f.metric],
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: InputDecoration(
                  labelText: f.label,
                  hintText: f.placeholder,
                  suffixText: f.unit,
                  border: const OutlineInputBorder(),
                ),
              ),
            ),
          const SizedBox(height: 10),
          Text(
            'Only filled fields are saved. Re-logging the same day overwrites it.',
            style: LifeText.mono(text.labelSmall?.copyWith(color: colors.mutedForeground)),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? 'Saving…' : 'Save'),
          ),
        ],
      ),
    );
  }
}
