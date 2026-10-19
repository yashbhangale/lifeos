import 'package:sqflite/sqflite.dart';

import '../converters.dart';
import '../models/ai_conversation.dart';
import '../models/ai_message.dart';

/// CRUD for `ai_conversations` and their `ai_messages`.
class AiDao {
  AiDao(this.db);
  final Database db;

  Future<List<ConversationRow>> conversations(String userId) async {
    final rows = await db.query(
      'ai_conversations',
      where: 'user_id = ?',
      whereArgs: [userId],
      orderBy: 'updated_at DESC',
    );
    return rows.map(ConversationRow.fromMap).toList();
  }

  Future<ConversationRow?> conversation(String id) async {
    final rows =
        await db.query('ai_conversations', where: 'id = ?', whereArgs: [id], limit: 1);
    return rows.isEmpty ? null : ConversationRow.fromMap(rows.first);
  }

  Future<void> upsertConversation(ConversationRow row) async {
    await db.insert('ai_conversations', row.toMap(),
        conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<void> touchConversation(String id, DateTime at) async {
    await db.update('ai_conversations', {'updated_at': dateToMillis(at)},
        where: 'id = ?', whereArgs: [id]);
  }

  Future<void> renameConversation(String id, String title) async {
    await db.update('ai_conversations', {'title': title}, where: 'id = ?', whereArgs: [id]);
  }

  Future<void> deleteConversation(String id) async {
    await db.delete('ai_conversations', where: 'id = ?', whereArgs: [id]);
  }

  Future<List<MessageRow>> messages(String conversationId) async {
    final rows = await db.query(
      'ai_messages',
      where: 'conversation_id = ?',
      whereArgs: [conversationId],
      orderBy: 'created_at ASC',
    );
    return rows.map(MessageRow.fromMap).toList();
  }

  Future<void> addMessage(MessageRow row) async {
    await db.insert('ai_messages', row.toMap(), conflictAlgorithm: ConflictAlgorithm.replace);
  }
}
