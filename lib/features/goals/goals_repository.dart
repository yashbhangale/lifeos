/// The write half of Goals — validation and mutations (PORT of
/// `src/actions/goals.ts`). The web app splits reads into `src/lib/goals.ts`
/// (already the `GoalDao`) and writes into a server action; this file is that
/// action, minus `FormData`/`revalidatePath` (the provider reloads instead).
library;

import '../../core/ids.dart';
import '../../data/db/models/goal.dart';
import '../../data/services.dart';

/// A validated goal payload — the Dart stand-in for the parsed `goalInput`
/// schema's `.data`. `description == null` means "no description" (the action's
/// `description || null`); `targetDate == null` means "no target".
class GoalInput {
  const GoalInput({
    required this.title,
    required this.description,
    required this.category,
    required this.targetDate,
    required this.progress,
  });

  final String title;
  final String? description;
  final String category;
  final DateTime? targetDate;
  final int progress;
}

/// Date-only target stored at **noon UTC** (PORT of `parseTargetDate`): midnight
/// would slide to the previous day when formatted in a zone behind UTC. A blank
/// or unparseable value becomes `null` rather than an error, matching the action.
DateTime? _parseTargetDate(String value) {
  final v = value.trim();
  if (v.isEmpty) return null;
  return DateTime.tryParse('${v}T12:00:00.000Z');
}

String _statusFor(int progress) => progress >= 100 ? 'completed' : 'active';

/// Validates raw form values against the `goalInput` schema's rules and messages.
/// Returns either an `error` (first failure, like `issues[0].message`) or a
/// ready-to-write `input`.
({String? error, GoalInput? input}) validateGoal({
  required String title,
  required String description,
  required String category,
  required String targetDateISO,
  required int progress,
}) {
  final t = title.trim();
  if (t.isEmpty) return (error: 'Give the goal a title.', input: null);
  if (t.length > 120) return (error: 'Title is too long.', input: null);

  final d = description.trim();
  if (d.length > 2000) return (error: 'Description is too long.', input: null);

  var c = category.trim();
  if (c.isEmpty) c = 'personal';
  if (c.length > 40) return (error: 'Category is too long.', input: null);

  return (
    error: null,
    input: GoalInput(
      title: t,
      description: d.isEmpty ? null : d,
      category: c,
      targetDate: _parseTargetDate(targetDateISO),
      progress: progress.clamp(0, 100).round(),
    ),
  );
}

class GoalsRepository {
  GoalsRepository(this._services);
  final Services _services;

  Future<List<GoalRow>> active(String userId) => _services.goals.active(userId);
  Future<List<GoalRow>> completed(String userId) => _services.goals.completed(userId);

  /// Creates a goal at the end of the manual order (`sortOrder = max + 1`), with
  /// status derived from progress.
  Future<void> create(String userId, GoalInput input) async {
    final max = await _services.goals.maxSortOrder(userId); // -1 when the user has none
    final now = DateTime.now().toUtc();
    await _services.goals.upsert(GoalRow(
      id: newId(),
      userId: userId,
      title: input.title,
      description: input.description,
      category: input.category,
      targetDate: input.targetDate,
      status: _statusFor(input.progress),
      progress: input.progress,
      sortOrder: (max < 0 ? 0 : max) + 1,
      createdAt: now,
      updatedAt: now,
    ));
  }

  /// Overwrites a goal's editable fields. Rebuilds the row (rather than
  /// `copyWith`) so `description`/`targetDate` can be *cleared*. `id`, `userId`,
  /// `createdAt` and `sortOrder` are preserved; status is re-derived.
  Future<void> update(GoalRow goal, GoalInput input) async {
    await _services.goals.upsert(GoalRow(
      id: goal.id,
      userId: goal.userId,
      title: input.title,
      description: input.description,
      category: input.category,
      targetDate: input.targetDate,
      status: _statusFor(input.progress),
      progress: input.progress,
      sortOrder: goal.sortOrder,
      createdAt: goal.createdAt,
      updatedAt: DateTime.now().toUtc(),
    ));
  }

  /// The high-frequency slider write: clamp, derive status, keep everything else.
  Future<void> setProgress(GoalRow goal, int progress) async {
    final value = progress.clamp(0, 100).round();
    await _services.goals.upsert(goal.copyWith(
      progress: value,
      status: _statusFor(value),
      updatedAt: DateTime.now().toUtc(),
    ));
  }

  Future<void> complete(GoalRow goal) async {
    await _services.goals.upsert(goal.copyWith(
      status: 'completed',
      progress: 100,
      updatedAt: DateTime.now().toUtc(),
    ));
  }

  /// Reopen restores to **99%**, not 0 (matches `reopenGoal`) — a completed goal
  /// was finished, reopening it just steps back below the line.
  Future<void> reopen(GoalRow goal) async {
    await _services.goals.upsert(goal.copyWith(
      status: 'active',
      progress: 99,
      updatedAt: DateTime.now().toUtc(),
    ));
  }

  Future<void> delete(GoalRow goal) => _services.goals.delete(goal.id, goal.userId);
}
