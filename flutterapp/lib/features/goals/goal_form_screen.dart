/// Create / edit a goal. All fields are local; validation and the write go
/// through [GoalsProvider] (which delegates to `validateGoal` + the repository),
/// so this screen just gathers input and surfaces the first error. The provider
/// instance is passed in explicitly because Navigator.push escapes the provider
/// subtree the Goals list set up.
library;

import 'package:flutter/material.dart';

import '../../core/date.dart';
import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../data/db/models/goal.dart';
import 'goal_categories.dart';
import 'goals_provider.dart';

class GoalFormScreen extends StatefulWidget {
  const GoalFormScreen({super.key, required this.provider, this.goal});

  final GoalsProvider provider;

  /// Null for "new goal"; a row for "edit".
  final GoalRow? goal;

  @override
  State<GoalFormScreen> createState() => _GoalFormScreenState();
}

class _GoalFormScreenState extends State<GoalFormScreen> {
  late final TextEditingController _title;
  late final TextEditingController _desc;
  late String _category;
  late String _targetISO;
  late int _progress;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final g = widget.goal;
    _title = TextEditingController(text: g?.title ?? '');
    _desc = TextEditingController(text: g?.description ?? '');
    _category = g?.category ?? 'personal';
    // The target is stored at noon UTC — read its UTC calendar date back out.
    _targetISO = g?.targetDate != null ? _isoFromDate(g!.targetDate!.toUtc()) : '';
    _progress = g?.progress ?? 0;
  }

  @override
  void dispose() {
    _title.dispose();
    _desc.dispose();
    super.dispose();
  }

  String _isoFromDate(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  DateTime _initialPickerDate() {
    if (_targetISO.isEmpty) return DateTime.now();
    final p = _targetISO.split('-').map(int.parse).toList();
    return DateTime(p[0], p[1], p[2]);
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _initialPickerDate(),
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    // Use the tapped calendar date directly; validateGoal re-stamps it noon UTC.
    if (picked != null) setState(() => _targetISO = _isoFromDate(picked));
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    final error = widget.goal == null
        ? await widget.provider.create(
            title: _title.text,
            description: _desc.text,
            category: _category,
            targetDateISO: _targetISO,
            progress: _progress,
          )
        : await widget.provider.update(
            widget.goal!,
            title: _title.text,
            description: _desc.text,
            category: _category,
            targetDateISO: _targetISO,
            progress: _progress,
          );
    if (!mounted) return;
    setState(() => _saving = false);
    if (error != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error)));
      return;
    }
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    final editing = widget.goal != null;
    // Include a custom (legacy) category so editing an off-list value keeps it.
    final categories = <String>{...kGoalCategories, _category}.toList();

    return Scaffold(
      appBar: AppBar(title: Text(editing ? 'Edit goal' : 'New goal')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            controller: _title,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(
              labelText: 'Title',
              hintText: 'Run a half marathon',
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
              hintText: 'Optional — why it matters, how you\'ll get there',
              border: OutlineInputBorder(),
              alignLabelWithHint: true,
            ),
          ),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _category,
            decoration: const InputDecoration(
              labelText: 'Category',
              border: OutlineInputBorder(),
            ),
            items: [
              for (final c in categories)
                DropdownMenuItem(value: c, child: Text(capitalize(c))),
            ],
            onChanged: (v) => setState(() => _category = v ?? 'personal'),
          ),
          const SizedBox(height: 4),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.flag_outlined),
            title: const Text('Target date'),
            subtitle: Text(_targetISO.isEmpty ? 'No target' : formatISODateFull(_targetISO)),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (_targetISO.isNotEmpty)
                  IconButton(
                    tooltip: 'Clear',
                    icon: const Icon(Icons.close),
                    onPressed: () => setState(() => _targetISO = ''),
                  ),
                TextButton(onPressed: _pickDate, child: const Text('Pick')),
              ],
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Text('Progress', style: LifeText.mono(text.labelLarge)),
              const Spacer(),
              Text('$_progress%', style: LifeText.mono(text.labelLarge)),
            ],
          ),
          Slider(
            value: _progress.toDouble(),
            max: 100,
            divisions: 20,
            label: '$_progress%',
            activeColor: colors.areaGoals,
            onChanged: (v) => setState(() => _progress = v.round()),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? 'Saving…' : (editing ? 'Save changes' : 'Create goal')),
          ),
        ],
      ),
    );
  }
}
