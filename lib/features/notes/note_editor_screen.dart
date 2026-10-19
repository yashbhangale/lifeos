/// Create / edit / trash a note. A note is either prose (a plain-text body) or a
/// checklist (one item per line in the `[ ]` / `[x]` format `parseChecklist`
/// understands, leading whitespace nesting an item). Saving routes to the right
/// sealed [NoteInput]; the wrapper stores it as a Google Doc. Delete is a move to
/// Drive's trash, never a permanent delete. The provider is passed in explicitly
/// because Navigator.push escapes its subtree.
library;

import 'package:flutter/material.dart';

import '../../core/theme/typography.dart';
import '../../google/notes.dart';
import 'notes_provider.dart';

class NoteEditorScreen extends StatefulWidget {
  const NoteEditorScreen({super.key, required this.provider, this.note});
  final NotesProvider provider;

  /// Null for "new note"; a note for "edit".
  final Note? note;

  @override
  State<NoteEditorScreen> createState() => _NoteEditorScreenState();
}

class _NoteEditorScreenState extends State<NoteEditorScreen> {
  late final TextEditingController _title;

  /// One controller serves both modes: the prose body, or the checklist source.
  /// Switching mode keeps the text so nothing the user typed is lost.
  late final TextEditingController _body;

  late bool _isList;
  bool _saving = false;
  bool _deleting = false;

  bool get _editing => widget.note != null;

  @override
  void initState() {
    super.initState();
    final note = widget.note;
    _title = TextEditingController(text: note?.title ?? '');
    _isList = note?.isList ?? false;
    _body = TextEditingController(
      text: note == null
          ? ''
          : (note.isList ? formatChecklist(note.items) : note.text),
    );
  }

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  void _toast(String message) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(_editing ? 'Edit note' : 'New note'),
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
              hintText: 'Optional — derived from the first line if left blank',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              ChoiceChip(
                label: const Text('Text'),
                selected: !_isList,
                onSelected: (_) => setState(() => _isList = false),
              ),
              const SizedBox(width: 8),
              ChoiceChip(
                label: const Text('Checklist'),
                selected: _isList,
                onSelected: (_) => setState(() => _isList = true),
              ),
            ],
          ),
          const SizedBox(height: 14),
          TextField(
            controller: _body,
            minLines: 8,
            maxLines: 24,
            textCapitalization: TextCapitalization.sentences,
            style: _isList ? LifeText.mono(Theme.of(context).textTheme.bodyMedium) : null,
            decoration: InputDecoration(
              labelText: _isList ? 'Items' : 'Note',
              alignLabelWithHint: true,
              helperMaxLines: 3,
              helperText: _isList
                  ? 'One item per line. Prefix [x] for done, [ ] for to-do. '
                      'Indent a line to nest it.'
                  : null,
              hintText: _isList ? '[ ] Buy milk\n[x] Call the bank\n  [ ] ask about fees' : null,
              border: const OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _saving ? null : _save,
            child: Text(_saving ? 'Saving…' : (_editing ? 'Save changes' : 'Create note')),
          ),
        ],
      ),
    );
  }

  Future<void> _save() async {
    setState(() => _saving = true);

    final title = _title.text.trim();
    final NoteInput input = _isList
        ? NoteListInput(title: title, items: parseChecklist(_body.text))
        : NoteTextInput(title: title, text: _body.text.trim());

    final error = await widget.provider.saveNote(input, id: widget.note?.id);
    if (!mounted) return;
    setState(() => _saving = false);
    if (error != null) {
      _toast(error);
      return;
    }
    Navigator.of(context).pop();
  }

  Future<void> _delete() async {
    final note = widget.note!;
    final title = note.title.isEmpty ? 'this note' : '"${note.title}"';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Delete $title?'),
        content: const Text('It moves to Drive’s trash, recoverable for 30 days.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok != true) return;

    setState(() => _deleting = true);
    final error = await widget.provider.trashNote(note.id);
    if (!mounted) return;
    setState(() => _deleting = false);
    if (error != null) {
      _toast(error);
      return;
    }
    Navigator.of(context).pop();
  }
}
