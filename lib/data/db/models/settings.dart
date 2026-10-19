import '../../../core/constants.dart';
import '../converters.dart';

/// Mirrors Prisma `Settings`. `aiApiKey` is deliberately absent — the key is a
/// secret and lives in `flutter_secure_storage`, not here.
class SettingsRow {
  const SettingsRow({
    required this.id,
    required this.userId,
    this.timezone = kDefaultTimezone,
    this.theme = kDefaultTheme,
    this.journalDocId,
    this.notesFolderId,
    this.healthSheetId,
    this.healthSheetRange = kDefaultHealthSheetRange,
    this.calendarIds = kDefaultCalendarIds,
    this.taskListId,
    this.aiProvider,
    this.aiModel,
    this.aiBaseUrl,
    required this.updatedAt,
  });

  final String id;
  final String userId;
  final String timezone;
  final String theme; // system | light | dark
  final String? journalDocId;
  final String? notesFolderId;
  final String? healthSheetId;
  final String healthSheetRange;
  final String calendarIds; // comma-separated
  final String? taskListId; // null = every list
  final String? aiProvider;
  final String? aiModel;
  final String? aiBaseUrl;
  final DateTime updatedAt;

  Map<String, Object?> toMap() => {
        'id': id,
        'user_id': userId,
        'timezone': timezone,
        'theme': theme,
        'journal_doc_id': journalDocId,
        'notes_folder_id': notesFolderId,
        'health_sheet_id': healthSheetId,
        'health_sheet_range': healthSheetRange,
        'calendar_ids': calendarIds,
        'task_list_id': taskListId,
        'ai_provider': aiProvider,
        'ai_model': aiModel,
        'ai_base_url': aiBaseUrl,
        'updated_at': dateToMillis(updatedAt),
      };

  factory SettingsRow.fromMap(Map<String, Object?> m) => SettingsRow(
        id: m['id'] as String,
        userId: m['user_id'] as String,
        timezone: m['timezone'] as String,
        theme: m['theme'] as String,
        journalDocId: m['journal_doc_id'] as String?,
        notesFolderId: m['notes_folder_id'] as String?,
        healthSheetId: m['health_sheet_id'] as String?,
        healthSheetRange: m['health_sheet_range'] as String,
        calendarIds: m['calendar_ids'] as String,
        taskListId: m['task_list_id'] as String?,
        aiProvider: m['ai_provider'] as String?,
        aiModel: m['ai_model'] as String?,
        aiBaseUrl: m['ai_base_url'] as String?,
        updatedAt: millisToDateReq(m['updated_at']),
      );

  SettingsRow copyWith({
    String? timezone,
    String? theme,
    Object? journalDocId = _sentinel,
    Object? notesFolderId = _sentinel,
    Object? healthSheetId = _sentinel,
    String? healthSheetRange,
    String? calendarIds,
    Object? taskListId = _sentinel,
    Object? aiProvider = _sentinel,
    Object? aiModel = _sentinel,
    Object? aiBaseUrl = _sentinel,
    DateTime? updatedAt,
  }) {
    return SettingsRow(
      id: id,
      userId: userId,
      timezone: timezone ?? this.timezone,
      theme: theme ?? this.theme,
      journalDocId: journalDocId == _sentinel ? this.journalDocId : journalDocId as String?,
      notesFolderId: notesFolderId == _sentinel ? this.notesFolderId : notesFolderId as String?,
      healthSheetId: healthSheetId == _sentinel ? this.healthSheetId : healthSheetId as String?,
      healthSheetRange: healthSheetRange ?? this.healthSheetRange,
      calendarIds: calendarIds ?? this.calendarIds,
      taskListId: taskListId == _sentinel ? this.taskListId : taskListId as String?,
      aiProvider: aiProvider == _sentinel ? this.aiProvider : aiProvider as String?,
      aiModel: aiModel == _sentinel ? this.aiModel : aiModel as String?,
      aiBaseUrl: aiBaseUrl == _sentinel ? this.aiBaseUrl : aiBaseUrl as String?,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  /// Calendar ids as a trimmed, non-empty list.
  List<String> get calendarIdList =>
      calendarIds.split(',').map((s) => s.trim()).where((s) => s.isNotEmpty).toList();
}

/// Distinguishes "not passed" from an explicit `null` in [SettingsRow.copyWith],
/// so a nullable field can actually be cleared.
const Object _sentinel = Object();
