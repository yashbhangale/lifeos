/// The authenticated HTTP layer over Google's REST APIs.
///
/// PORT of `src/lib/google/client.ts`. Responsibilities:
///   - attach the current access token to every request
///   - refresh it ~60s before expiry, with a **single-flight** guard so N
///     parallel dashboard reads trigger exactly one refresh
///   - on a 401, force one refresh and retry the request once
///   - map failures to a typed exception, and wrap a whole read in [safeSource]
///     so one broken integration degrades a single card, never the page
library;

import 'dart:convert';

import 'package:http/http.dart' as http;

import '../core/constants.dart';
import '../core/result.dart';
import '../data/db/daos/account_dao.dart';
import '../data/db/daos/user_dao.dart';
import '../data/db/models/account.dart';
import '../data/secure_store.dart';
import 'oauth.dart';

/// A Google API failure. `needsReconnect` flags an auth problem the user must
/// fix by re-signing-in, as opposed to a transient error worth retrying.
class GoogleApiException implements Exception {
  const GoogleApiException(this.message, {this.needsReconnect = false, this.status});
  final String message;
  final bool needsReconnect;
  final int? status;
  @override
  String toString() => 'GoogleApiException($status: $message)';
}

class GoogleClient {
  GoogleClient({
    required SecureStore secure,
    required AccountDao accounts,
    required UserDao users,
    http.Client? httpClient,
  })  : _secure = secure,
        _accounts = accounts,
        _users = users,
        _http = httpClient ?? http.Client();

  final SecureStore _secure;
  final AccountDao _accounts;
  final UserDao _users;
  final http.Client _http;

  Future<String>? _refreshing;

  // ─── Token management ───────────────────────────────────────────────────────

  Future<String?> _currentUserId() async => (await _users.current())?.id;

  /// A valid access token, refreshing if the stored one is within the skew
  /// window of expiring (or if [force] is set after a 401).
  Future<String> _accessToken({bool force = false}) async {
    if (!force) {
      final userId = await _currentUserId();
      final account = userId == null ? null : await _accounts.forUser(userId);
      final token = await _secure.accessToken();
      const skew = Duration(seconds: kTokenRefreshSkewSeconds);
      if (account != null &&
          token != null &&
          account.expiresAt.isAfter(DateTime.now().toUtc().add(skew))) {
        return token;
      }
    }
    return _refresh();
  }

  /// Single-flight refresh: concurrent callers await the same in-flight future.
  Future<String> _refresh() {
    return _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);
  }

  Future<String> _doRefresh() async {
    final refreshToken = await _secure.refreshToken();
    if (refreshToken == null) {
      throw const GoogleApiException('Not connected', needsReconnect: true, status: 401);
    }

    final GoogleTokens tokens;
    try {
      tokens = await refreshAccessToken(refreshToken, client: _http);
    } on OAuthException catch (e) {
      throw GoogleApiException(e.message, needsReconnect: e.invalidGrant, status: 401);
    }

    await _secure.setAccessToken(tokens.accessToken);
    // Google rotates a refresh token only rarely; keep the new one if sent.
    if (tokens.refreshToken != null) {
      await _secure.setRefreshToken(tokens.refreshToken);
    }

    final userId = await _currentUserId();
    if (userId != null) {
      final existing = await _accounts.forUser(userId);
      await _accounts.upsert(AccountRow(
        id: existing?.id ?? userId,
        userId: userId,
        expiresAt: tokens.expiresAt,
        scope: tokens.scope,
        updatedAt: DateTime.now().toUtc(),
      ));
    }

    return tokens.accessToken;
  }

  // ─── Requests ──────────────────────────────────────────────────────────────

  /// Sends a request with the bearer token attached, refreshing + retrying once
  /// on a 401. Returns the raw response; callers decode.
  Future<http.Response> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    Object? body,
  }) async {
    Future<http.Response> once(String token) {
      final req = http.Request(method, url);
      req.headers['Authorization'] = 'Bearer $token';
      if (headers != null) req.headers.addAll(headers);
      if (body != null) {
        req.body = body is String ? body : jsonEncode(body);
        req.headers.putIfAbsent('Content-Type', () => 'application/json');
      }
      return _http.send(req).then(http.Response.fromStream);
    }

    var res = await once(await _accessToken());
    if (res.statusCode == 401) {
      res = await once(await _accessToken(force: true));
    }
    return res;
  }

  /// GET returning decoded JSON, or throwing [GoogleApiException] on failure.
  Future<dynamic> getJson(Uri url, {Map<String, String>? headers}) async {
    return _decode(await request('GET', url, headers: headers));
  }

  /// GET returning the raw response body as text — for endpoints that hand back
  /// something other than JSON, like Drive's `files.export?mimeType=text/plain`.
  /// Throws [GoogleApiException] on a non-2xx status.
  Future<String> getText(Uri url, {Map<String, String>? headers}) async {
    final res = await request('GET', url, headers: headers);
    if (res.statusCode >= 200 && res.statusCode < 300) return res.body;
    throw _errorFor(res);
  }

  Future<dynamic> postJson(Uri url, {Object? body, Map<String, String>? headers}) async {
    return _decode(await request('POST', url, body: body, headers: headers));
  }

  Future<dynamic> patchJson(Uri url, {Object? body, Map<String, String>? headers}) async {
    return _decode(await request('PATCH', url, body: body, headers: headers));
  }

  Future<dynamic> putJson(Uri url, {Object? body, Map<String, String>? headers}) async {
    return _decode(await request('PUT', url, body: body, headers: headers));
  }

  /// DELETE — many Google endpoints return an empty 204, so no JSON is decoded.
  Future<void> delete(Uri url, {Map<String, String>? headers}) async {
    final res = await request('DELETE', url, headers: headers);
    if (res.statusCode >= 300 && res.statusCode != 404) {
      throw _errorFor(res);
    }
  }

  dynamic _decode(http.Response res) {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      if (res.body.isEmpty) return null;
      return jsonDecode(res.body);
    }
    throw _errorFor(res);
  }

  GoogleApiException _errorFor(http.Response res) {
    String message = 'HTTP ${res.statusCode}';
    try {
      final json = jsonDecode(res.body);
      if (json is Map && json['error'] != null) {
        final err = json['error'];
        message = err is Map ? (err['message']?.toString() ?? message) : err.toString();
      }
    } catch (_) {}
    // 401 = expired/invalid credentials; 403 can be a revoked scope. Both mean
    // "reconnect". Everything else is transient.
    final needsReconnect = res.statusCode == 401 || res.statusCode == 403;
    return GoogleApiException(message, needsReconnect: needsReconnect, status: res.statusCode);
  }

  // ─── Graceful degradation ───────────────────────────────────────────────────

  /// Runs [fn] and folds any failure into a [Source], so `Future.wait` over many
  /// of these never rejects. PORT of `safeSource` in `client.ts`.
  Future<Source<T>> safeSource<T>(String area, Future<T> Function() fn) async {
    try {
      return SourceOk(await fn());
    } on GoogleApiException catch (e) {
      return SourceError(e.message, needsReconnect: e.needsReconnect);
    } catch (e) {
      return SourceError('$area failed: $e');
    }
  }

  void close() => _http.close();
}
