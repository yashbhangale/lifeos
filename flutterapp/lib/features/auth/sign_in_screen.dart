import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/ids.dart';
import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';
import '../../data/db/models/user.dart';
import '../../data/services.dart';
import '../../google/oauth.dart';
import 'session.dart';

/// Sign-in screen shown whenever there's no local user.
///
/// The primary button runs the real Google OAuth grant (system browser + PKCE,
/// wired in **P3**). A secondary "local account" path creates a User row directly
/// so the shell and the local-only features (Goals, Settings, Health) stay
/// reachable without a Google project configured — handy for development and for
/// anyone who hasn't set up `--dart-define=GOOGLE_CLIENT_ID`.
class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key});

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  bool _busy = false;

  Future<void> _signInWithGoogle() async {
    // Capture before the first await — no BuildContext use across async gaps.
    final session = context.read<SessionController>();
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    try {
      await session.signInWithGoogle();
      // The router's redirect (listening to the session) moves us to /home.
    } on OAuthException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } catch (_) {
      messenger.showSnackBar(
        const SnackBar(content: Text('Sign-in failed. Please try again.')),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _useLocalAccount() async {
    final services = context.read<Services>();
    final session = context.read<SessionController>();
    setState(() => _busy = true);
    final now = DateTime.now().toUtc();
    final user = UserRow(
      id: newId(),
      googleSub: 'local-dev',
      email: 'local@device',
      name: 'Local account',
      createdAt: now,
      updatedAt: now,
    );
    await services.users.upsert(user);
    await session.onSignedIn(user);
    // The router's redirect (listening to the session) moves us to /home.
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final textTheme = Theme.of(context).textTheme;

    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 32),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Personal OS',
                textAlign: TextAlign.center,
                style: LifeText.display(textTheme.displaySmall),
              ),
              const SizedBox(height: 8),
              Text(
                'Your calendar, tasks, journal, notes, goals and health —\none quiet place.',
                textAlign: TextAlign.center,
                style: textTheme.bodyMedium?.copyWith(color: colors.mutedForeground),
              ),
              const SizedBox(height: 40),
              FilledButton.icon(
                onPressed: _busy ? null : _signInWithGoogle,
                icon: _busy ? const SizedBox.shrink() : const Icon(Icons.login),
                label: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: _busy
                      ? const SizedBox(
                          height: 18,
                          width: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text('Sign in with Google'),
                ),
              ),
              const SizedBox(height: 12),
              TextButton(
                onPressed: _busy ? null : _useLocalAccount,
                child: const Text('Continue with a local account (dev)'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
