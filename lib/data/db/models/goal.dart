import '../converters.dart';

/// Mirrors Prisma `Goal`. `status` is derived from `progress` in the repository
/// (>=100 ⇒ completed), matching the web app's `goals.ts`.
class GoalRow {
  const GoalRow({
    required this.id,
    required this.userId,
    required this.title,
    this.description,
    this.category = 'personal',
    this.targetDate,
    this.status = 'active',
    this.progress = 0,
    this.sortOrder = 0,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String userId;
  final String title;
  final String? description;
  final String category;
  final DateTime? targetDate;
  final String status; // active | completed | archived
  final int progress; // 0..100
  final int sortOrder;
  final DateTime createdAt;
  final DateTime updatedAt;

  Map<String, Object?> toMap() => {
        'id': id,
        'user_id': userId,
        'title': title,
        'description': description,
        'category': category,
        'target_date': dateToMillis(targetDate),
        'status': status,
        'progress': progress,
        'sort_order': sortOrder,
        'created_at': dateToMillis(createdAt),
        'updated_at': dateToMillis(updatedAt),
      };

  factory GoalRow.fromMap(Map<String, Object?> m) => GoalRow(
        id: m['id'] as String,
        userId: m['user_id'] as String,
        title: m['title'] as String,
        description: m['description'] as String?,
        category: m['category'] as String,
        targetDate: millisToDate(m['target_date']),
        status: m['status'] as String,
        progress: (m['progress'] as int),
        sortOrder: (m['sort_order'] as int),
        createdAt: millisToDateReq(m['created_at']),
        updatedAt: millisToDateReq(m['updated_at']),
      );

  /// A partial copy for the progress/status writes (`setGoalProgress`,
  /// `completeGoal`, `reopenGoal`). `id`, `userId` and `createdAt` are immutable
  /// here. Note: passing `null` keeps the current value — this can't *clear*
  /// `description`/`targetDate`; the goal form rebuilds a fresh row for that.
  GoalRow copyWith({
    String? title,
    String? description,
    String? category,
    DateTime? targetDate,
    String? status,
    int? progress,
    int? sortOrder,
    DateTime? updatedAt,
  }) {
    return GoalRow(
      id: id,
      userId: userId,
      title: title ?? this.title,
      description: description ?? this.description,
      category: category ?? this.category,
      targetDate: targetDate ?? this.targetDate,
      status: status ?? this.status,
      progress: progress ?? this.progress,
      sortOrder: sortOrder ?? this.sortOrder,
      createdAt: createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }
}
