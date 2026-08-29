/// App-wide session state: who's signed in, their settings, and the derived
/// theme mode and timezone. The router listens to this to gate the signed-in
/// routes, and `MaterialApp` reads `themeMode` from it.
library;

import 'package:flutter/material.dart';

import '../../core/date.dart';
import '../../core/ids.dart';
import '../../data/db/models/account.dart';
import '../../data/db/models/settings.dart';
import '../../data/db/models/user.dart';
import '../../data/services.dart';
import '../../google/oauth.dart';
import '../../google/provision.dart';

class SessionController extends ChangeNotifier {
  SessionController(this._services);
  final Services _services;

  UserRow? _user;
  SettingsRow? _settings;
  bool _loading = true;

  UserRow? get user => _user;
  SettingsRow? get settings => _settings;
  bool get isLoading => _loading;
  bool get isSignedIn => _user != null;

  /// IANA timezone the whole app computes day-boundaries in.
  String get timezone => safeTimezone(_settings?.timezone);

  ThemeMode get themeMode => switch (_settings?.theme) {
        'light' => ThemeMode.light,
        'dark' => ThemeMode.dark,
        _ => ThemeMode.system,
      };

  /// Loads the current user + settings from SQLite. Called once at startup.
  Future<void> load() async {
    _user = await _services.users.current();
    if (_user != null) {
      _settings = await _services.settings.ensureForUser(_user!.id);
    }
    _loading = false;
    notifyListeners();
  }

  /// Re-reads settings after an edit so theme/timezone changes take effect.
  Future<void> reloadSettings() async {
    if (_user == null) return;
    _settings = await _services.settings.forUser(_user!.id);
    notifyListeners();
  }

  /// Adopts a freshly signed-in user (called by the auth flow in P3).
  Future<void> onSignedIn(UserRow user) async {
    _user = user;
    _settings = await _services.settings.ensureForUser(user.id);
    notifyListeners();
  }

  /// Runs the interactive Google grant, persists the identity + tokens, and
  /// adopts the user. Tokens go to secure storage; only expiry + scope land in
  /// the `accounts` row. Throws [OAuthException] on failure/cancellation (the
  /// caller shows the message). On success the router redirect moves to the shell.
  Future<void> signInWithGoogle() async {
    final result = await authorizeWithGoogle();
    final profile = result.profile;
    final now = DateTime.now().toUtc();

    final existing = await _services.users.byGoogleSub(profile.sub);
    final prior = await _services.users.current();
    // Single-user device: if the stored row is a different identity (e.g. the
    // dev local account), clear it so we don't orphan its data under a stale id.
    if (prior != null && prior.id != existing?.id) {
      await _services.users.deleteAll(); // cascades to settings/goals/health/chats
    }

    final user = UserRow(
      id: existing?.id ?? newId(),
      googleSub: profile.sub,
      email: profile.email,
      name: profile.name,
      image: profile.picture,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    );
    await _services.users.upsert(user);

    await _services.secure.setAccessToken(result.tokens.accessToken);
    if (result.tokens.refreshToken != null) {
      await _services.secure.setRefreshToken(result.tokens.refreshToken);
    }

    final existingAccount = await _services.accounts.forUser(user.id);
    await _services.accounts.upsert(AccountRow(
      id: existingAccount?.id ?? user.id,
      userId: user.id,
      expiresAt: result.tokens.expiresAt,
      scope: result.tokens.scope,
      updatedAt: now,
    ));

    _user = user;
    _settings = await _services.settings.ensureForUser(user.id);

    // First-sign-in provisioning of the journal Doc + notes folder. Idempotent
    // and documented never-throw, so a hiccup here can't fail an otherwise good
    // sign-in — the Journal/Notes pages still offer to create the resource on
    // demand. Re-read settings so any freshly-written ids show up immediately.
    try {
      await provisionGoogleResources(
        settings: _services.settings,
        client: _services.google,
        userId: user.id,
      );
      _settings = await _services.settings.forUser(user.id);
    } catch (_) {
      // Belt-and-braces: keep the just-ensured settings and carry on.
    }

    notifyListeners();
  }

  /// Revokes the Google grant (best-effort) and wipes all local data + tokens.
  Future<void> signOut() async {
    final refresh = await _services.secure.refreshToken();
    if (refresh != null) {
      await revokeToken(refresh);
    }
    await _services.secure.clearGoogleTokens();
    await _services.users.deleteAll(); // cascades to settings, goals, health, chats
    _user = null;
    _settings = null;
    notifyListeners();
  }
}
