/// New journal entry. The heading defaults to today in the exact
/// `journalHeadingDate` shape so `parseHeadingDate` round-trips it; if an entry
/// with that heading already exists, the write appends to it rather than making a
/// duplicate (the repository routes create-vs-append via `hasEntry`). The provider
/// is passed in explicitly because Navigator.push escapes its subtree.
library;

import 'package:flutter/material.dart';

import '../../core/theme/typography.dart';
import 'journal_provider.dart';

class NewEntryScreen extends StatefulWidget {
  const NewEntryScreen({super.key, required this.provider});
  final JournalProvider provider;

  @override
  State<NewEntryScreen> createState() => _NewEntryScreenState();
}

class _NewEntryScreenState extends State<NewEntryScreen> {
  late final TextEditingController _heading;
  late final TextEditingController _body;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _heading = TextEditingController(text: widget.provider.todayHeading);
    _body = TextEditingController();
  }

  @override
  void dispose() {
    _heading.dispose();
    _body.dispose();
    super.dispose();
  }

  void _toast(String message) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _save() async {
    final heading = _heading.text.trim();
    final body = _body.text.trim();
    if (heading.isEmpty) {
      _toast('Give the entry a heading.');
      return;
    }
    if (body.isEmpty) {
      _toast('Write something first.');
      return;
    }

    setState(() => _saving = true);
    final error = await widget.provider.addEntry(heading, body);
    if (!mounted) return;
    setState(() => _saving = false);
    if (error != null) {
      _toast(error);
      return;
    }
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: const Text('New entry')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            controller: _heading,
            style: LifeText.mono(text.bodyMedium),
            decoration: const InputDecoration(
              labelText: 'Heading',
              helperText: 'Matching an existing heading appends to that entry.',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _body,
            autofocus: true,
            minLines: 8,
            maxLines: 20,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(
              labelText: 'Entry',
              hintText: 'What happened today?',
              border: OutlineInputBorder(),
              alignLabelWithHint: true,
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? 'Saving…' : 'Save entry'),
          ),
        ],
      ),
    );
  }
}
