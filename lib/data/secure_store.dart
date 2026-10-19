/// The only place secrets live on device: the Google access/refresh tokens and
/// the user-supplied AI API key. Backed by `flutter_secure_storage` (Android
/// Keystore-encrypted), never the SQLite database.
library;

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class SecureStore {
  SecureStore([FlutterSecureStorage? storage])
      : _storage = storage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(encryptedSharedPreferences: true),
            );

  final FlutterSecureStorage _storage;

  static const _kAccessToken = 'google_access_token';
  static const _kRefreshToken = 'google_refresh_token';
  static const _kAiApiKey = 'ai_api_key';

  Future<String?> accessToken() => _storage.read(key: _kAccessToken);
  Future<String?> refreshToken() => _storage.read(key: _kRefreshToken);
  Future<String?> aiApiKey() => _storage.read(key: _kAiApiKey);

  Future<void> setAccessToken(String? value) => _writeOrDelete(_kAccessToken, value);
  Future<void> setRefreshToken(String? value) => _writeOrDelete(_kRefreshToken, value);
  Future<void> setAiApiKey(String? value) => _writeOrDelete(_kAiApiKey, value);

  /// Wipe just the Google tokens (disconnect), leaving the AI key in place.
  Future<void> clearGoogleTokens() async {
    await _storage.delete(key: _kAccessToken);
    await _storage.delete(key: _kRefreshToken);
  }

  Future<void> clearAll() => _storage.deleteAll();

  Future<void> _writeOrDelete(String key, String? value) =>
      (value == null || value.isEmpty)
          ? _storage.delete(key: key)
          : _storage.write(key: key, value: value);
}
