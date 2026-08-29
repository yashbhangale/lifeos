/// Journal tab (P4, backed by a Google Doc). Entries are parsed from the doc and
/// listed newest-first; a search box filters client-side. Writing is insert-only
/// — a new entry is created or appended by heading, and an entry's detail view
/// can append more text to it. When no journal doc exists yet, the screen offers
/// to provision one.
library;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/date.dart';
import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../data/services.dart';
import '../../google/docs.dart';
import '../auth/session.dart';
import '../common/reconnect_banner.dart';
import 'journal_provider.dart';
import 'new_entry_screen.dart';

class JournalScreen extends StatelessWidget {
  const JournalScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (ctx) =>
          JournalProvider(ctx.read<Services>(), ctx.read<SessionController>())..load(),
      child: const _JournalView(),
    );
  }
}

class _JournalView extends StatelessWidget {
  const _JournalView();

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<JournalProvider>();

    return Scaffold(
      appBar: AppBar(title: const Text('Journal')),
      floatingActionButton: (provider.needsDoc || provider.loading)
          ? null
          : FloatingActionButton.extended(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute(builder: (_) => NewEntryScreen(provider: provider)),
              ),
              icon: const Icon(Icons.add),
              label: const Text('New entry'),
            ),
      body: Column(
        children: [
          if (provider.needsReconnect)
            ReconnectBanner(
              message: 'Reconnect Google to open your journal.',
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

  Widget _body(BuildContext context, JournalProvider p) {
    if (p.needsDoc) {
      return _NeedsDoc(
        creating: p.creating,
        onCreate: () async {
          final error = await p.createDoc();
          if (error != null && context.mounted) {
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error)));
          }
        },
      );
    }
    if (p.loading && p.journal == null) {
      return const _Filler(child: CircularProgressIndicator());
    }
    if (p.error != null) {
      return _Filler(child: Text(p.error!, textAlign: TextAlign.center));
    }

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: TextField(
            onChanged: p.search,
            decoration: InputDecoration(
              isDense: true,
              prefixIcon: const Icon(Icons.search, size: 20),
              hintText: 'Search entries',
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
            child: p.searching ? _results(context, p) : _entries(context, p),
          ),
        ),
      ],
    );
  }

  Widget _entries(BuildContext context, JournalProvider p) {
    if (p.entries.isEmpty) {
      return const _Filler(child: Text('No entries yet.\nTap “New entry” to start.',
          textAlign: TextAlign.center));
    }
    return ListView.builder(
      padding: const EdgeInsets.only(bottom: 96),
      itemCount: p.entries.length,
      itemBuilder: (_, i) => _EntryTile(
        entry: p.entries[i],
        onTap: () => _openEntry(context, p, p.entries[i]),
      ),
    );
  }

  Widget _results(BuildContext context, JournalProvider p) {
    if (p.results.isEmpty) {
      return _Filler(child: Text('No matches for “${p.query.trim()}”.'));
    }
    return ListView.builder(
      padding: const EdgeInsets.only(bottom: 96),
      itemCount: p.results.length,
      itemBuilder: (_, i) {
        final r = p.results[i];
        return _EntryTile(
          entry: r.entry,
          snippet: r.snippet,
          onTap: () => _openEntry(context, p, r.entry),
        );
      },
    );
  }

  void _openEntry(BuildContext context, JournalProvider p, JournalEntry entry) {
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => _EntryDetailScreen(provider: p, entry: entry)),
    );
  }
}

class _EntryTile extends StatelessWidget {
  const _EntryTile({required this.entry, required this.onTap, this.snippet});
  final JournalEntry entry;
  final VoidCallback onTap;
  final String? snippet;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    final preview = snippet ?? entry.body.replaceAll(RegExp(r'\s+'), ' ').trim();

    return ListTile(
      onTap: onTap,
      title: Text(
        entry.heading.isEmpty ? '(untitled entry)' : entry.heading,
        style: LifeText.display(text.titleSmall),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
      subtitle: preview.isEmpty
          ? null
          : Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(
                preview,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: text.bodySmall?.copyWith(color: colors.mutedForeground),
              ),
            ),
      trailing: const Icon(Icons.chevron_right, size: 18),
    );
  }
}

/// Read view of one entry, with an insert-only "Append" action.
class _EntryDetailScreen extends StatelessWidget {
  const _EntryDetailScreen({required this.provider, required this.entry});
  final JournalProvider provider;
  final JournalEntry entry;

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(
        title: Text(entry.heading, overflow: TextOverflow.ellipsis),
        actions: [
          TextButton(
            onPressed: () => _append(context),
            child: const Text('Append'),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (entry.date != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Text(
                formatISODateFull(entry.date!),
                style: LifeText.mono(text.labelMedium?.copyWith(color: colors.mutedForeground)),
              ),
            ),
          SelectableText(
            entry.body.isEmpty ? '(no body)' : entry.body,
            style: text.bodyLarge,
          ),
        ],
      ),
    );
  }

  Future<void> _append(BuildContext context) async {
    final controller = TextEditingController();
    final textToAdd = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Append to entry'),
        content: TextField(
          controller: controller,
          autofocus: true,
          minLines: 3,
          maxLines: 8,
          textCapitalization: TextCapitalization.sentences,
          decoration: const InputDecoration(
            hintText: 'Add more to this entry…',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, controller.text.trim()),
            child: const Text('Append'),
          ),
        ],
      ),
    );

    if (textToAdd == null || textToAdd.isEmpty || !context.mounted) return;
    final error = await provider.appendToEntry(entry.heading, textToAdd);
    if (!context.mounted) return;
    if (error != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error)));
      return;
    }
    // The list behind us has reloaded; return to it so the appended text shows.
    Navigator.of(context).pop();
  }
}

class _NeedsDoc extends StatelessWidget {
  const _NeedsDoc({required this.onCreate, required this.creating});
  final VoidCallback onCreate;
  final bool creating;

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
              Icon(Icons.book_outlined, size: 44, color: colors.areaJournal),
              const SizedBox(height: 16),
              Text('No journal yet', style: LifeText.display(text.titleLarge)),
              const SizedBox(height: 8),
              Text(
                'Your journal is a single Google Doc this app appends to — never '
                'editing or deleting what’s already there.',
                textAlign: TextAlign.center,
                style: text.bodyMedium?.copyWith(color: colors.mutedForeground),
              ),
              const SizedBox(height: 20),
              FilledButton.icon(
                onPressed: creating ? null : onCreate,
                icon: creating
                    ? const SizedBox(
                        width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.add),
                label: Text(creating ? 'Creating…' : 'Create journal'),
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
