import '../converters.dart';

/// Mirrors Prisma `AIConversation`.
class ConversationRow {
  const ConversationRow({
    required this.id,
    required this.userId,
    this.title = 'New chat',
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String userId;
  final String title;
  final DateTime createdAt;
  final DateTime updatedAt;

  Map<String, Object?> toMap() => {
        'id': id,
        'user_id': userId,
        'title': title,
        'created_at': dateToMillis(createdAt),
        'updated_at': dateToMillis(updatedAt),
      };

  factory ConversationRow.fromMap(Map<String, Object?> m) => ConversationRow(
        id: m['id'] as String,
        userId: m['user_id'] as String,
        title: m['title'] as String,
        createdAt: millisToDateReq(m['created_at']),
        updatedAt: millisToDateReq(m['updated_at']),
      );
}
