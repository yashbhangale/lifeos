import '../converters.dart';

/// Mirrors Prisma `Account`, minus the secrets. The access/refresh tokens live
/// in `flutter_secure_storage`; only the non-sensitive expiry and granted scope
/// are kept in the database.
class AccountRow {
  const AccountRow({
    required this.id,
    required this.userId,
    required this.expiresAt,
    required this.scope,
    required this.updatedAt,
  });

  final String id;
  final String userId;
  final DateTime expiresAt;
  final String scope;
  final DateTime updatedAt;

  Map<String, Object?> toMap() => {
        'id': id,
        'user_id': userId,
        'expires_at': dateToMillis(expiresAt),
        'scope': scope,
        'updated_at': dateToMillis(updatedAt),
      };

  factory AccountRow.fromMap(Map<String, Object?> m) => AccountRow(
        id: m['id'] as String,
        userId: m['user_id'] as String,
        expiresAt: millisToDateReq(m['expires_at']),
        scope: m['scope'] as String,
        updatedAt: millisToDateReq(m['updated_at']),
      );
}
