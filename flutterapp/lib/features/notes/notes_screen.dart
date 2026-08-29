/// Notes tab (P4, Drive-backed). One Google Doc per note, text or checklist, with
/// a client-side search and trash-not-delete. Two gates precede the list: a
/// missing Drive scope offers to re-grant, and a missing notes folder offers to
/// provision one. All reads are live (caching arrives in P6).
library;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../data/services.dart';
import '../../google/notes.dart';
import '../auth/session.dart';
import '../common/reconnect_banner.dart';
import 'note_editor_screen.dart';
import 'notes_provider.dart';

class NotesScreen extends StatelessWidget {
  const NotesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (ctx) =>
          NotesProvider(ctx.read<Services>(), ctx.read<SessionController>())..load(),
      child: const _NotesView(),
    );
  }
}

class _NotesView extends StatelessWidget {
  const _NotesView();

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<NotesProvider>();
    final showFab = !provider.needsConsent && !provider.needsFolder && !provider.loading;

    return Scaffold(
      appBar: AppBar(title: const Text('Notes')),
      floatingActionButton: showFab
          ? FloatingActionButton.extended(
              onPressed: () => _openEditor(context, provider),
              icon: const Icon(Icons.add),
              label: const Text('New note'),
            )
          : null,
      body: Column(
        children: [
          if (provider.needsReconnect)
            ReconnectBanner(
              message: 'Reconnect Google to see your notes.',
              onReconnect: () async {
                await context.read<SessionController>().signInWithGoogle();
                await provider.load();
              },
            ),
          Expanded(child: _body(context, provider)),
        ],
      ),
    );
  }

  Future<void> _openEditor(BuildContext context, NotesProvider provider, {Note? note}) {
    return Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => NoteEditorScreen(provider: provider, note: note)),
    );
  }

  Widget _body(BuildContext context, NotesProvider p) {
    if (p.needsConsent) {
      return _Gate(
        icon: Icons.lock_outline,
        title: 'Drive access needed',
        message: 'Notes are stored as Google Docs in your Drive. Grant Drive access '
            'to create and read them.',
        actionLabel: 'Grant Drive access',
        busy: false,
        onAction: () async {
          await context.read<SessionController>().signInWithGoogle();
          await p.load();
        },
      );
    }
    if (p.needsFolder) {
      return _Gate(
        icon: Icons.create_new_folder_outlined,
        title: 'No notes folder yet',
        message: 'Your notes live in a dedicated Drive folder this app creates.',
        actionLabel: 'Create notes folder',
        busy: p.creatingFolder,
        onAction: () async {
          final error = await p.createFolder();
          if (error != null && context.mounted) {
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error)));
          }
        },
      );
    }
    if (p.loading && p.notes.isEmpty) {
      return const _Filler(child: CircularProgressIndicator());
    }
    if (p.error != null) {
      return _Filler(child: Text(p.error!, textAlign: TextAlign.center));
    }

    final visible = p.visible;
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: TextField(
            onChanged: p.search,
            decoration: InputDecoration(
              isDense: true,
              prefixIcon: const Icon(Icons.search, size: 20),
              hintText: 'Search notes',
              border: const OutlineInputBorder(),
              suffixIcon: p.searching
                  ? IconButton(
                      icon: const Icon(Icons.clear, size: 18),
                      onPressed: () => p.search(''),
                    )
                  : null,
            ),
          ),
        ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: p.load,
            child: visible.isEmpty
                ? _Filler(
                    child: Text(
                      p.searching ? 'No matches for “${p.query.trim()}”.' : 'No notes yet.',
                    ),
                  )
                : ListView.builder(
                    padding: const EdgeInsets.only(bottom: 96),
                    itemCount: visible.length,
                    itemBuilder: (_, i) => _NoteTile(
                      note: visible[i],
                      onTap: () => _openEditor(context, p, note: visible[i]),
                    ),
                  ),
          ),
        ),
      ],
    );
  }
}

class _NoteTile extends StatelessWidget {
  const _NoteTile({required this.note, required this.onTap});
  final Note note;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    final title = note.title.isEmpty ? '(untitled)' : note.title;

    return ListTile(
      onTap: onTap,
      leading: Icon(
        note.isList ? Icons.checklist_outlined : Icons.notes_outlined,
        color: colors.areaNotes,
      ),
      title: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis),
      subtitle: Text(
        _preview(note),
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: text.bodySmall?.copyWith(color: colors.mutedForeground),
      ),
    );
  }

  String _preview(Note note) {
    if (note.isList) {
      if (note.items.isEmpty) return 'Empty checklist';
      return note.items
          .take(4)
          .map((i) => '${i.checked ? '☑' : '☐'} ${i.text}')
          .join('   ');
    }
    return note.text.replaceAll(RegExp(r'\s+'), ' ').trim();
  }
}

/// A full-screen "do this first" prompt for the consent / folder gates.
class _Gate extends StatelessWidget {
  const _Gate({
    required this.icon,
    required this.title,
    required this.message,
    required this.actionLabel,
    required this.onAction,
    required this.busy,
  });

  final IconData icon;
  final String title;
  final String message;
  final String actionLabel;
  final Future<void> Function() onAction;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return ListView(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(32, 80, 32, 32),
          child: Column(
            children: [
              Icon(icon, size: 44, color: colors.areaNotes),
              const SizedBox(height: 16),
              Text(title, style: LifeText.display(text.titleLarge)),
              const SizedBox(height: 8),
              Text(
                message,
                textAlign: TextAlign.center,
                style: text.bodyMedium?.copyWith(color: colors.mutedForeground),
              ),
              const SizedBox(height: 20),
              FilledButton.icon(
                onPressed: busy ? null : onAction,
                icon: busy
                    ? const SizedBox(
                        width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.check),
                label: Text(busy ? 'Working…' : actionLabel),
              ),
            ],
          ),
        ),
      ],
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
