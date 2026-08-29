/// A slim inline banner shown above a feature list when a Google read fails with
/// an auth error (`needsReconnect`). The action re-runs the Google consent flow,
/// which refreshes the tokens and any newly-granted scopes, then reloads.
library;

import 'package:flutter/material.dart';

import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';

class ReconnectBanner extends StatefulWidget {
  const ReconnectBanner({
    super.key,
    required this.onReconnect,
    this.message = 'Your Google connection needs attention.',
  });

  /// Typically re-runs `SessionController.signInWithGoogle()` then reloads.
  final Future<void> Function() onReconnect;
  final String message;

  @override
  State<ReconnectBanner> createState() => _ReconnectBannerState();
}

class _ReconnectBannerState extends State<ReconnectBanner> {
  bool _busy = false;

  Future<void> _run() async {
    setState(() => _busy = true);
    try {
      await widget.onReconnect();
    } catch (_) {
      // The reconnect flow surfaces its own errors; nothing to add here.
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final text = Theme.of(context).textTheme;
    return Material(
      color: colors.secondary,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
        child: Row(
          children: [
            Icon(Icons.link_off, size: 18, color: colors.destructive),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                widget.message,
                style: LifeText.mono(text.bodySmall?.copyWith(color: colors.destructive)),
              ),
            ),
            TextButton(
              onPressed: _busy ? null : _run,
              child: Text(_busy ? '…' : 'Reconnect'),
            ),
          ],
        ),
      ),
    );
  }
}
