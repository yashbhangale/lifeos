/// The tool contract and the context every tool runs against. PORT of the shared
/// pieces of `src/lib/ai/tools/*`.
///
/// A [Tool] pairs a model-facing [ToolSpec] (name/description/JSON-Schema) with a
/// [parse] that validates the model's raw args into a clean map, and a [run] that
/// performs the action and returns a one-line confirmation string. The
/// `destructive` flag marks delete/cancel tools — the confirm-first rule is
/// enforced by the agent *prompt*, but the flag lets the UI add a client-side
/// guard on destructive action chips.
///
/// [ToolContext] is the tools' handle on the app: the [Services] container and
/// the current [SessionController], plus lazily-built repositories/APIs so a tool
/// body reads `ctx.tasks`, `ctx.calendar`, … without wiring each dependency.
library;

import '../../data/db/models/settings.dart';
import '../../data/services.dart';
import '../../features/auth/session.dart';
import '../../features/goals/goals_repository.dart';
import '../../features/notes/notes_repository.dart';
import '../../features/tasks/tasks_repository.dart';
import '../../google/calendar.dart';
import '../../google/docs.dart';
import '../../google/tasks.dart';
import '../provider.dart';
import '../validate.dart';

/// Validates and coerces the model's raw arguments. Never throws — a problem is
/// returned as `error` for the agent to relay back to the model.
typedef ToolParse = ParseResult Function(Map<String, dynamic> args);

/// Performs the action against [ToolContext] and returns a short confirmation.
/// May throw [ToolException] (or a Google/OAuth exception) — the agent's
/// `describe` turns it into a message.
typedef ToolRun = Future<String> Function(ToolContext ctx, Map<String, dynamic> data);

class Tool {
  const Tool({
    required this.spec,
    required this.parse,
    required this.run,
    this.destructive = false,
  });

  final ToolSpec spec;
  final ToolParse parse;
  final ToolRun run;

  /// Deletes/cancels — subject to the confirm-first rule in the agent prompt.
  final bool destructive;

  String get name => spec.name;
}

/// The dependencies a tool's [run] acts through. One instance per agent run; the
/// repositories/APIs are built on first use.
class ToolContext {
  ToolContext(this.services, this.session);

  final Services services;
  final SessionController session;

  String get userId => session.user!.id;
  String get timezone => session.timezone;
  SettingsRow get settings => session.settings!;

  late final TasksRepository tasks = TasksRepository(services, session);
  late final NotesRepository notes = NotesRepository(services, session);
  late final GoalsRepository goals = GoalsRepository(services);
  late final CalendarApi calendar = CalendarApi(services.google);
  late final DocsApi docs = DocsApi(services.google);

  /// Flat, all-lists task reads for `list_tasks` — [TasksRepository] nests
  /// subtasks and reads only the configured list, which the tool must bypass.
  late final TasksApi tasksApi = TasksApi(services.google);
}
