/// Google OAuth for a **public/native client** — PKCE, no client secret.
///
/// PORT of `src/lib/google/oauth.ts` minus the secret. The interactive consent
/// step (opening the system browser) is added in P3 via `flutter_appauth`; the
/// pieces here — the token exchange, the refresh, the revoke, and reading the
/// profile out of the id_token — are all plain HTTPS and need no plugin.
library;

import 'dart:convert';

import 'package:flutter_appauth/flutter_appauth.dart';
import 'package:http/http.dart' as http;

import '../core/constants.dart';

/// A token set from Google's token endpoint.
class GoogleTokens {
  const GoogleTokens({
    required this.accessToken,
    required this.expiresAt,
    required this.scope,
    this.refreshToken,
    this.idToken,
  });

  final String accessToken;

  /// Absent on a refresh response — Google only issues it once, at first consent.
  final String? refreshToken;
  final DateTime expiresAt;
  final String scope;
  final String? idToken;
}

/// The identity claims read out of an `id_token`.
class GoogleProfile {
  const GoogleProfile({required this.sub, required this.email, this.name, this.picture});
  final String sub;
  final String email;
  final String? name;
  final String? picture;
}

/// Thrown when Google's token endpoint rejects a grant. `invalidGrant` means the
/// refresh token is dead (revoked, or expired in testing mode) — the caller must
/// re-consent rather than retry.
class OAuthException implements Exception {
  const OAuthException(this.message, {this.invalidGrant = false});
  final String message;
  final bool invalidGrant;
  @override
  String toString() => 'OAuthException($message)';
}

/// Exchanges an authorization `code` (+ PKCE verifier) for tokens.
Future<GoogleTokens> exchangeCode({
  required String code,
  required String codeVerifier,
  required String redirectUri,
  http.Client? client,
}) {
  return _tokenRequest(
    {
      'grant_type': 'authorization_code',
      'code': code,
      'code_verifier': codeVerifier,
      'redirect_uri': redirectUri,
      'client_id': kGoogleClientId,
    },
    client: client,
  );
}

/// Trades a refresh token for a fresh access token. The response carries no new
/// refresh token, so the caller keeps the existing one.
Future<GoogleTokens> refreshAccessToken(String refreshToken, {http.Client? client}) {
  return _tokenRequest(
    {
      'grant_type': 'refresh_token',
      'refresh_token': refreshToken,
      'client_id': kGoogleClientId,
    },
    client: client,
  );
}

Future<GoogleTokens> _tokenRequest(
  Map<String, String> body, {
  http.Client? client,
}) async {
  final c = client ?? http.Client();
  try {
    final res = await c.post(
      Uri.parse(kOAuthTokenEndpoint),
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: body,
    );

    final json = _tryDecode(res.body);
    if (res.statusCode != 200) {
      final error = (json?['error'] as String?) ?? 'token_request_failed';
      throw OAuthException(
        (json?['error_description'] as String?) ?? error,
        invalidGrant: error == 'invalid_grant',
      );
    }

    final expiresIn = (json?['expires_in'] as num?)?.toInt() ?? 3600;
    return GoogleTokens(
      accessToken: json!['access_token'] as String,
      refreshToken: json['refresh_token'] as String?,
      expiresAt: DateTime.now().toUtc().add(Duration(seconds: expiresIn)),
      scope: (json['scope'] as String?) ?? kGoogleScopes.join(' '),
      idToken: json['id_token'] as String?,
    );
  } finally {
    if (client == null) c.close();
  }
}

/// Best-effort token revocation for disconnect. Never throws.
Future<void> revokeToken(String token, {http.Client? client}) async {
  final c = client ?? http.Client();
  try {
    await c.post(
      Uri.parse(kOAuthRevokeEndpoint),
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: {'token': token},
    );
  } catch (_) {
    // Disconnect proceeds regardless — the local wipe is what matters.
  } finally {
    if (client == null) c.close();
  }
}

/// Reads the identity claims from a JWT `id_token` without verifying the
/// signature — we received it directly from Google's token endpoint over TLS, so
/// it's trusted by transport, exactly as the web app treats it.
GoogleProfile? profileFromIdToken(String? idToken) {
  if (idToken == null) return null;
  final parts = idToken.split('.');
  if (parts.length != 3) return null;
  try {
    final payload = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))))
        as Map<String, Object?>;
    final sub = payload['sub'] as String?;
    final email = payload['email'] as String?;
    if (sub == null || email == null) return null;
    return GoogleProfile(
      sub: sub,
      email: email,
      name: payload['name'] as String?,
      picture: payload['picture'] as String?,
    );
  } catch (_) {
    return null;
  }
}

Map<String, Object?>? _tryDecode(String body) {
  try {
    return jsonDecode(body) as Map<String, Object?>;
  } catch (_) {
    return null;
  }
}

// ─── Interactive consent (flutter_appauth: system browser + PKCE) ─────────────

/// The token set plus decoded identity from a completed interactive sign-in.
class GoogleSignInResult {
  const GoogleSignInResult({required this.tokens, required this.profile});
  final GoogleTokens tokens;
  final GoogleProfile profile;
}

const FlutterAppAuth _appAuth = FlutterAppAuth();

/// Explicit endpoints (no discovery round-trip) — mirrors the web app pointing
/// straight at Google's OAuth 2 endpoints.
const AuthorizationServiceConfiguration _googleServiceConfig =
    AuthorizationServiceConfiguration(
  authorizationEndpoint: kOAuthAuthorizationEndpoint,
  tokenEndpoint: kOAuthTokenEndpoint,
);

/// Opens the system browser for Google consent (PKCE, no secret), exchanges the
/// code for tokens, and reads the profile out of the id_token.
///
/// `access_type=offline` + `prompt=consent` force Google to return a **refresh
/// token** (without `prompt=consent`, a returning user gets none); the plugin
/// handles PKCE. Throws [OAuthException] on any failure or cancellation.
Future<GoogleSignInResult> authorizeWithGoogle() async {
  if (kGoogleClientId.isEmpty) {
    throw const OAuthException(
      'No GOOGLE_CLIENT_ID. Pass --dart-define=GOOGLE_CLIENT_ID=…apps.googleusercontent.com',
    );
  }

  final AuthorizationTokenResponse result;
  try {
    result = await _appAuth.authorizeAndExchangeCode(
      AuthorizationTokenRequest(
        kGoogleClientId,
        kOAuthRedirectUri,
        serviceConfiguration: _googleServiceConfig,
        scopes: kGoogleScopes,
        additionalParameters: const {
          'access_type': 'offline',
          'include_granted_scopes': 'true',
          'prompt': 'consent',
        },
      ),
    );
  } catch (e) {
    // The plugin throws on user-cancel or a native/browser failure; normalize it.
    throw OAuthException('Google sign-in failed or was cancelled: $e');
  }

  final accessToken = result.accessToken;
  if (accessToken == null) {
    throw const OAuthException('Google did not return an access token.');
  }
  final profile = profileFromIdToken(result.idToken);
  if (profile == null) {
    throw const OAuthException('Could not read your Google profile from the sign-in.');
  }

  final tokens = GoogleTokens(
    accessToken: accessToken,
    refreshToken: result.refreshToken,
    expiresAt: (result.accessTokenExpirationDateTime ??
            DateTime.now().add(const Duration(hours: 1)))
        .toUtc(),
    scope: (result.scopes == null || result.scopes!.isEmpty)
        ? kGoogleScopes.join(' ')
        : result.scopes!.join(' '),
    idToken: result.idToken,
  );
  return GoogleSignInResult(tokens: tokens, profile: profile);
}
