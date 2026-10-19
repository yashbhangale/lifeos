import '../converters.dart';

/// Mirrors Prisma `User`. Single-user app, but keyed on Google's stable `sub`.
class UserRow {
  const UserRow({
    required this.id,
    required this.googleSub,
    required this.email,
    this.name,
    this.image,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String googleSub;
  final String email;
  final String? name;
  final String? image;
  final DateTime createdAt;
  final DateTime updatedAt;

  Map<String, Object?> toMap() => {
        'id': id,
        'google_sub': googleSub,
        'email': email,
        'name': name,
        'image': image,
        'created_at': dateToMillis(createdAt),
        'updated_at': dateToMillis(updatedAt),
      };

  factory UserRow.fromMap(Map<String, Object?> m) => UserRow(
        id: m['id'] as String,
        googleSub: m['google_sub'] as String,
        email: m['email'] as String,
        name: m['name'] as String?,
        image: m['image'] as String?,
        createdAt: millisToDateReq(m['created_at']),
        updatedAt: millisToDateReq(m['updated_at']),
      );

  UserRow copyWith({String? email, String? name, String? image, DateTime? updatedAt}) =>
      UserRow(
        id: id,
        googleSub: googleSub,
        email: email ?? this.email,
        name: name ?? this.name,
        image: image ?? this.image,
        createdAt: createdAt,
        updatedAt: updatedAt ?? this.updatedAt,
      );
}
