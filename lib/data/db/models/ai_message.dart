import '../converters.dart';

/// Mirrors Prisma `AIMessage`.
class MessageRow {
  const MessageRow({
    required this.id,
    required this.conversationId,
    required this.role,
    required this.content,
    required this.createdAt,
  });

  final String id;
  final String conversationId;
  final String role; // user | assistant
  final String content;
  final DateTime createdAt;

  Map<String, Object?> toMap() => {
        'id': id,
        'conversation_id': conversationId,
        'role': role,
        'content': content,
        'created_at': dateToMillis(createdAt),
      };

  factory MessageRow.fromMap(Map<String, Object?> m) => MessageRow(
        id: m['id'] as String,
        conversationId: m['conversation_id'] as String,
        role: m['role'] as String,
        content: m['content'] as String,
        createdAt: millisToDateReq(m['created_at']),
      );
}
